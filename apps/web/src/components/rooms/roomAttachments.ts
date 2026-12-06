import { attachmentUploadError } from "@t3tools/client-runtime/state/attachment-uploads";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import {
  deletePendingAttachmentUpload,
  formatAttachmentSize,
  runAttachmentUploadCycle,
} from "@t3tools/client-runtime/state/attachments";
import {
  AuthOrchestrationOperateScope,
  ChatAttachmentId,
  isProviderSendTurnSupportedImageMimeType,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  type ChatAttachment,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";

import {
  classifyComposerAttachmentFile,
  normalizeComposerImageFileMimeType,
} from "~/components/chat/composerAttachmentFiles";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { attachmentEnvironment } from "~/state/attachments";
import { readEnvironmentScope, readPreparedConnection } from "~/state/session";

export interface PreparedRoomFile {
  readonly kind: "image" | "file";
  readonly file: File;
  readonly mimeType: string;
}

/** Validates and classifies a local File before uploading it into a collaboration room. */
export function prepareRoomAttachmentFile(
  rawFile: File,
):
  | { readonly ok: true; readonly prepared: PreparedRoomFile }
  | { readonly ok: false; readonly reason: string } {
  const file = normalizeComposerImageFileMimeType(rawFile);
  const classification = classifyComposerAttachmentFile(file);
  if (classification === "unsupported-image") {
    return { ok: false, reason: "Unsupported image format." };
  }
  const kind: "image" | "file" =
    classification === "image" && isProviderSendTurnSupportedImageMimeType(file.type)
      ? "image"
      : "file";
  const maxBytes =
    kind === "image" ? PROVIDER_SEND_TURN_MAX_IMAGE_BYTES : PROVIDER_SEND_TURN_MAX_FILE_BYTES;
  if (file.size > maxBytes) {
    return {
      ok: false,
      reason: `File exceeds the ${formatAttachmentSize(maxBytes)} limit.`,
    };
  }
  if (kind === "file" && file.size < 1) {
    return { ok: false, reason: "Empty files cannot be attached." };
  }
  const mimeType = (file.type || "application/octet-stream").toLowerCase();
  return { ok: true, prepared: { kind, file, mimeType } };
}

function postRoomAttachmentBytes(input: {
  readonly url: string;
  readonly file: File;
  readonly mimeType: string;
  readonly signal: AbortSignal;
}): Promise<void> {
  const xhr = new XMLHttpRequest();
  return new Promise<void>((resolve, reject) => {
    xhr.open("POST", input.url, true);
    xhr.setRequestHeader("Content-Type", input.mimeType);
    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Upload rejected (${xhr.status})`));
    });
    xhr.addEventListener("error", () => reject(new Error("Upload failed")));
    xhr.addEventListener("abort", () => reject(new Error("Upload cancelled")));
    input.signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(input.file);
  });
}

/** Uploads one file as a pending attachment and returns its ChatAttachment descriptor. */
export async function uploadRoomAttachmentFile(input: {
  readonly environmentId: EnvironmentId;
  readonly prepared: PreparedRoomFile;
  readonly signal?: AbortSignal;
}): Promise<ChatAttachment> {
  if (!readEnvironmentScope(input.environmentId, AuthOrchestrationOperateScope)) {
    throw new Error("This connection cannot upload attachments.");
  }
  const { kind, file, mimeType } = input.prepared;
  const controller = new AbortController();
  const forwardAbort = () => controller.abort();
  input.signal?.addEventListener("abort", forwardAbort, { once: true });

  try {
    const cycle = runAttachmentUploadCycle({
      registry: appAtomRegistry,
      createUploadUrl: attachmentEnvironment.createUploadUrl,
      remove: attachmentEnvironment.remove,
      environmentId: input.environmentId,
      upload: {
        ...(kind === "file" ? { type: "file" as const } : {}),
        name: file.name,
        mimeType,
        sizeBytes: file.size,
      },
      resolveUploadUrl: (relativeUrl) => {
        const connection = readPreparedConnection(input.environmentId);
        return connection ? resolveAssetUrl(connection.httpBaseUrl, relativeUrl) : null;
      },
      transport: (url) =>
        Effect.tryPromise({
          try: (fiberSignal) => {
            const onAbort = () => controller.abort();
            fiberSignal.addEventListener("abort", onAbort, { once: true });
            return postRoomAttachmentBytes({
              url,
              file,
              mimeType,
              signal: controller.signal,
            }).finally(() => fiberSignal.removeEventListener("abort", onAbort));
          },
          catch: attachmentUploadError,
        }),
    });

    const result = await Effect.runPromise(cycle);
    if (result.status !== "uploaded") {
      if (result.attachmentId !== null) {
        releaseRoomPendingAttachment(input.environmentId, result.attachmentId);
      }
      const err = result.error;
      throw err instanceof Error
        ? err
        : new Error(typeof err === "string" ? err : Cause.pretty(Cause.fail(err)));
    }

    return {
      type: kind,
      id: ChatAttachmentId.make(result.attachmentId),
      name: file.name,
      mimeType,
      sizeBytes: file.size,
    };
  } finally {
    input.signal?.removeEventListener("abort", forwardAbort);
  }
}

/** Releases a pending uploaded file when a user removes it before sending. */
export function releaseRoomPendingAttachment(
  environmentId: EnvironmentId,
  attachmentId: string,
): void {
  deletePendingAttachmentUpload({
    registry: appAtomRegistry,
    remove: attachmentEnvironment.remove,
    environmentId,
    attachmentId,
  });
}
