import type { VibeLearningStepsBlock } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { VibeLearningDiagram } from "./VibeLearningDiagram";

describe("VibeLearningDiagram multi-step SVG visibility", () => {
  it("hides earlier single-slot captions and superseded open-ended step text when stepping to page 4/4", async () => {
    const block: VibeLearningStepsBlock = {
      t: "view",
      kind: "steps",
      title: "Multi-step overlap check",
      steps: [
        { say: "Step one summary" },
        { say: "Step two summary" },
        { say: "Step three summary" },
        { say: "Step four summary" },
      ],
      svg: [
        `<svg viewBox="0 0 600 500" xmlns="http://www.w3.org/2000/svg">`,
        `<g data-step="1"><text x="40" y="60" font-size="14">Persistent Stage Header</text></g>`,
        `<g data-step="3"><text x="400" y="260" font-size="12">Table missing</text></g>`,
        `<g data-step="4"><text x="400" y="260" font-size="12">REV 05 ready</text></g>`,
        `<g data-say="1"><rect x="30" y="460" width="540" height="28" rx="14" /><text x="300" y="479" text-anchor="middle" font-size="15">Caption one in bottom pill</text></g>`,
        `<g data-say="2"><rect x="30" y="460" width="540" height="28" rx="14" /><text x="300" y="479" text-anchor="middle" font-size="15">Caption two in bottom pill</text></g>`,
        `<g data-say="3"><rect x="30" y="460" width="540" height="28" rx="14" /><text x="300" y="479" text-anchor="middle" font-size="15">Caption three in bottom pill</text></g>`,
        `<g data-say="4"><rect x="30" y="460" width="540" height="28" rx="14" /><text x="300" y="479" text-anchor="middle" font-size="15">Caption four active now</text></g>`,
        `</svg>`,
      ].join(""),
    };

    // Standalone diagram component without route navigation.
    await using screen = await render(<VibeLearningDiagram block={block} />, { router: false });

    const nextButton = screen.container.querySelector<HTMLButtonElement>("[data-vl-step-next]")!;
    await userEvent.click(nextButton);
    await userEvent.click(nextButton);
    await userEvent.click(nextButton);

    await expect.element(screen.getByText("4/4")).toBeVisible();

    for (const pageNum of ["1", "2", "3"]) {
      const pastSay = screen.container.querySelector<SVGElement>(`[data-say="${pageNum}"]`)!;
      expect(pastSay.style.opacity).toBe("0");
      expect(pastSay.style.visibility).toBe("hidden");
    }

    const activeSay = screen.container.querySelector<SVGElement>(`[data-say="4"]`)!;
    expect(activeSay.style.opacity).toBe("1");
    expect(activeSay.style.visibility).toBe("");

    const replacedStep = screen.container.querySelector<SVGElement>(`[data-step="3"]`)!;
    expect(replacedStep.style.opacity).toBe("0");
    expect(replacedStep.style.visibility).toBe("hidden");

    const currentStep = screen.container.querySelector<SVGElement>(`[data-step="4"]`)!;
    expect(currentStep.style.opacity).toBe("1");
    expect(currentStep.style.visibility).toBe("");

    const headerStep = screen.container.querySelector<SVGElement>(`[data-step="1"]`)!;
    expect(headerStep.style.opacity).toBe("1");
    expect(headerStep.style.visibility).toBe("");
  });

  it("dims earlier non-overlapping vertical data-say narrative rows", async () => {
    const block: VibeLearningStepsBlock = {
      t: "view",
      kind: "steps",
      title: "Stacked vertical captions",
      steps: [{ say: "Row 1" }, { say: "Row 2" }, { say: "Row 3" }],
      svg: [
        `<svg viewBox="0 0 600 320" xmlns="http://www.w3.org/2000/svg">`,
        `<g data-say="1"><text x="30" y="200" font-size="15">First stacked line</text></g>`,
        `<g data-say="2"><text x="30" y="228" font-size="15">Second stacked line</text></g>`,
        `<g data-say="3"><text x="30" y="256" font-size="15">Third stacked line</text></g>`,
        `</svg>`,
      ].join(""),
    };

    // Standalone diagram component without route navigation.
    await using screen = await render(<VibeLearningDiagram block={block} />, { router: false });

    const nextButton = screen.container.querySelector<HTMLButtonElement>("[data-vl-step-next]")!;
    await userEvent.click(nextButton);
    await userEvent.click(nextButton);

    await expect.element(screen.getByText("3/3")).toBeVisible();

    for (const pageNum of ["1", "2"]) {
      const pastSay = screen.container.querySelector<SVGElement>(`[data-say="${pageNum}"]`)!;
      expect(pastSay.style.opacity).toBe("0.28");
      expect(pastSay.style.visibility).toBe("");
    }

    const activeSay = screen.container.querySelector<SVGElement>(`[data-say="3"]`)!;
    expect(activeSay.style.opacity).toBe("1");
    expect(activeSay.style.visibility).toBe("");
  });
});
