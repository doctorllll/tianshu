/**
 * Python 3.8+ stdlib workflow runner script executed inside an isolated subprocess.
 * Communicates over a loopback TCP socket (`127.0.0.1`) with newline-delimited JSON
 * authenticated by a per-run bearer token.
 */
export const PYTHON_WORKFLOW_HARNESS = String.raw`import asyncio
import contextlib
import inspect
import io
import json
import os
import sys
import traceback
import uuid

_PORT = int(os.environ["TIANSHU_WF_PORT"])
_TOKEN = os.environ["TIANSHU_WF_TOKEN"]
_SCRIPT_PATH = os.environ["TIANSHU_WF_SCRIPT_PATH"]
_ARGS = json.loads(os.environ.get("TIANSHU_WF_ARGS_JSON", "{}"))
_WORKSPACE = os.environ.get("TIANSHU_WF_WORKSPACE", "")
WORKSPACES = (_WORKSPACE,) if _WORKSPACE else ()


class _Bridge:
    def __init__(self, reader, writer):
        self.reader = reader
        self.writer = writer
        self.pending = {}
        self._write_lock = asyncio.Lock()
        self._reader_task = None

    async def start(self):
        await self.send({"type": "hello", "token": _TOKEN})
        self._reader_task = asyncio.create_task(self._read_loop())

    async def _read_loop(self):
        try:
            while True:
                line = await self.reader.readline()
                if not line:
                    break
                msg = json.loads(line.decode("utf-8"))
                if msg.get("type") == "agent_result":
                    req_id = msg.get("reqId")
                    fut = self.pending.pop(req_id, None)
                    if fut is not None and not fut.done():
                        fut.set_result(msg)
        except Exception:
            pass
        finally:
            for fut in list(self.pending.values()):
                if not fut.done():
                    fut.set_exception(RuntimeError("Workflow bridge disconnected."))
            self.pending.clear()

    async def send(self, payload):
        data = (json.dumps(payload, ensure_ascii=False) + "\n").encode("utf-8")
        async with self._write_lock:
            self.writer.write(data)
            await self.writer.drain()

    async def request_agent(self, payload):
        req_id = payload["reqId"]
        loop = asyncio.get_running_loop()
        fut = loop.create_future()
        self.pending[req_id] = fut
        await self.send(payload)
        result = await fut
        if not result.get("ok"):
            raise RuntimeError(result.get("error") or "Agent step failed.")
        return result

    async def close(self):
        if self._reader_task is not None:
            self._reader_task.cancel()
            with contextlib.suppress(BaseException):
                await self._reader_task
        with contextlib.suppress(BaseException):
            self.writer.close()
            await self.writer.wait_closed()


def _make_runtime(bridge):
    state = {"phase": ""}

    def phase(name):
        state["phase"] = str(name)
        phase_name = state["phase"]
        async def _send():
            await bridge.send({"type": "phase", "name": phase_name})
        asyncio.create_task(_send())

    def log(*values):
        text = " ".join(str(v) for v in values)
        phase_name = state["phase"]
        async def _send():
            await bridge.send({"type": "log", "phase": phase_name, "message": text})
        asyncio.create_task(_send())

    class _WorkflowAgent:
        def __init__(self, initial_prompt=None, *, slot="default", schema=None, role=None, workspace=None):
            self._initial_prompt = initial_prompt
            self._slot = str(slot or "default")
            self._schema = schema
            self._role = str(role) if role is not None else ""
            self._workspace = str(workspace) if workspace is not None else None
            self.thread_id = None
            self._single_use_consumed = False

        def _ensure_req(self, prompt_text, schema, role):
            req_id = str(uuid.uuid4())
            effective_prompt = prompt_text
            if self.thread_id is None and self._initial_prompt and prompt_text != self._initial_prompt:
                effective_prompt = f"{self._initial_prompt}\n\n{prompt_text}"
            payload = {
                "type": "run_agent",
                "reqId": req_id,
                "phase": state["phase"],
                "slot": self._slot,
                "prompt": str(effective_prompt),
                "schema": schema if schema is not None else self._schema,
                "role": str(role if role is not None else (self._role or "")),
                "workspace": self._workspace,
                "threadId": self.thread_id,
            }
            return req_id, payload

        async def _run_call(self, prompt_text, schema=None, role=None):
            req_id, payload = self._ensure_req(prompt_text, schema, role)
            res = await bridge.request_agent(payload)
            if res.get("threadId"):
                self.thread_id = res["threadId"]
            return res.get("value")

        def __await__(self):
            if self._single_use_consumed:
                raise RuntimeError("Awaited workflow agent cannot be awaited twice.")
            self._single_use_consumed = True
            if self._initial_prompt is None:
                raise RuntimeError("agent() requires a prompt when awaited directly.")
            return self._run_call(self._initial_prompt).__await__()

        def __call__(self, prompt, schema=None, role=None):
            co = self._run_call(prompt, schema=schema, role=role)
            return co

    def agent(prompt=None, *, slot="default", schema=None, role=None, workspace=None):
        return _WorkflowAgent(prompt, slot=slot, schema=schema, role=role, workspace=workspace)

    async def parallel(*args):
        if not args:
            return []
        if (
            len(args) == 2
            and not isinstance(args[0], _WorkflowAgent)
            and not inspect.isawaitable(args[0])
            and callable(args[1])
            and not isinstance(args[1], _WorkflowAgent)
        ):
            items_list = list(args[0])
            fn = args[1]
            if not items_list:
                return []

            async def _invoke(item):
                res = fn(item)
                if inspect.isawaitable(res):
                    return await res
                return res

            coros = [_invoke(item) for item in items_list]
        else:
            raw = (
                list(args[0])
                if len(args) == 1
                and not isinstance(args[0], (_WorkflowAgent, str, bytes))
                and not inspect.isawaitable(args[0])
                else list(args)
            )
            if not raw:
                return []

            async def _await_item(item):
                if inspect.isawaitable(item):
                    return await item
                if callable(item) and not isinstance(item, _WorkflowAgent):
                    res = item()
                    return await res if inspect.isawaitable(res) else res
                return item

            coros = [_await_item(item) for item in raw]

        tasks = [asyncio.create_task(c) for c in coros]
        try:
            return await asyncio.gather(*tasks)
        except BaseException:
            for t in tasks:
                if not t.done():
                    t.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            raise

    async def pipeline(items, fn):
        results = []
        for item in items:
            res = fn(item)
            if inspect.isawaitable(res):
                res = await res
            results.append(res)
        return results

    return {
        "args": _ARGS,
        "WORKSPACES": WORKSPACES,
        "phase": phase,
        "log": log,
        "agent": agent,
        "parallel": parallel,
        "pipeline": pipeline,
        "json": json,
        "asyncio": asyncio,
    }


def _compile_user_script(source):
    indented = "\n".join(("    " + line) if line else "" for line in source.splitlines())
    wrapped = "async def __tianshu_wf_main__():\n" + (indented or "    pass") + "\n"
    code = compile(wrapped, "<workflow>", "exec")
    return code, 1


def _format_user_traceback(exc, line_offset):
    tb_lines = traceback.extract_tb(exc.__traceback__)
    user_frames = [f for f in tb_lines if f.filename == "<workflow>"]
    if not user_frames:
        return "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))
    last = user_frames[-1]
    user_line = max(1, (last.lineno or 1) - line_offset)
    return f"{type(exc).__name__} at script line {user_line}: {exc}"


async def _main():
    reader, writer = await asyncio.open_connection("127.0.0.1", _PORT)
    bridge = _Bridge(reader, writer)
    await bridge.start()
    line_offset = 1
    try:
        with open(_SCRIPT_PATH, "r", encoding="utf-8") as fh:
            source = fh.read()
        code, line_offset = _compile_user_script(source)
        ns = _make_runtime(bridge)
        exec(code, ns, ns)
        stdout_buf = io.StringIO()
        with contextlib.redirect_stdout(stdout_buf):
            ret = await ns["__tianshu_wf_main__"]()
        printed = stdout_buf.getvalue()
        if ret is not None and printed.strip() == "":
            printed = json.dumps(ret, ensure_ascii=False, indent=2) if isinstance(ret, (dict, list)) else str(ret)
        await bridge.send({"type": "done", "ok": True, "output": printed})
    except BaseException as exc:
        msg = _format_user_traceback(exc, line_offset)
        print(msg, file=sys.stderr)
        with contextlib.suppress(BaseException):
            await bridge.send({"type": "done", "ok": False, "error": msg})
        sys.exit(1)
    finally:
        await bridge.close()


if __name__ == "__main__":
    asyncio.run(_main())
`;
