import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import {
  SitePickerPopover,
  PICKER_MIN_HEIGHT,
  PICKER_TOP_MARGIN,
} from "~/components/board/modals/SitePickerPopover";
import { fullDayDroppableId, poolFullDayId } from "~/components/board/boardIds";
import type { Project } from "~/types";
import type { SitePickerTarget } from "~/components/board/types";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

// jsdom does no layout, so these tests assert the computed clamp variable and
// the scroll structure, not real pixel positions.

const projects: Project[] = Array.from({ length: 40 }, (_, i) => ({
  id: `p${i + 1}`,
  name: `Site ${i + 1}`,
  description: null,
  status: "active",
  constructionManagerId: null,
  constructionManagerName: null,
}));

function target(overrides: Partial<SitePickerTarget> = {}): SitePickerTarget {
  return {
    employeeId: "e1",
    day: "Monday",
    sourceCellId: poolFullDayId("Monday"),
    dayPart: "full_day",
    left: 50,
    top: 100,
    ...overrides,
  };
}

function renderPicker(t: SitePickerTarget) {
  const { container } = render(
    <SitePickerPopover sitePickerFor={t} projects={projects} onAssign={vi.fn()} onSendToPool={vi.fn()} />,
  );
  return container.querySelector<HTMLElement>(".site-picker")!;
}

describe("SitePickerPopover viewport clamp", () => {
  it("clamps its height to the space above the anchor button", () => {
    const root = renderPicker(target({ top: 400 }));
    expect(root.style.getPropertyValue("--picker-max-h")).toBe(`${400 - 8 - PICKER_TOP_MARGIN}px`);
  });

  it("never clamps below the minimum height, even when anchored near the top", () => {
    const root = renderPicker(target({ top: 20 }));
    expect(root.style.getPropertyValue("--picker-max-h")).toBe(`${PICKER_MIN_HEIGHT}px`);
  });

  it("scrolls the site list internally while the heading stays outside it", () => {
    const root = renderPicker(target());
    const list = screen.getByTestId("site-picker-list");
    expect(root).toHaveClass("flex", "flex-col", "overflow-hidden");
    expect(list).toHaveClass("overflow-y-auto", "min-h-0", "flex-1");
    expect(list.querySelectorAll("button")).toHaveLength(40);
    expect(list).not.toHaveTextContent("assignToSite");
    expect(root).toHaveTextContent("assignToSite");
  });

  it("keeps 'back to pool' pinned outside the scrolling list", () => {
    renderPicker(target({ sourceCellId: fullDayDroppableId("p3", "Monday") }));
    const list = screen.getByTestId("site-picker-list");
    const backToPool = screen.getByText("backToPool");
    expect(list).not.toContainElement(backToPool);
  });
});
