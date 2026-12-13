import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { BoardClient } from "~/components/board/BoardClient";
import { getWeekDateMap, toDateParam } from "~/lib/week";
import type { Assignment, Availability, BoardWeek, Employee, Project } from "~/types";

// ── Mocks ────────────────────────────────────────────────────────────────────
// BoardClient talks to the server exclusively through these "use server" action
// modules (never fetch/Prisma directly), so mocking them at the module boundary
// is enough to drive the component fully offline.

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key,
  useLocale: () => "en-GB",
}));

const routerRefresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: routerRefresh, push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/board",
}));

// Not under test here — Sidebar pulls in better-auth's session client, which
// would otherwise try to hit the network for every render.
vi.mock("~/components/Sidebar", () => ({
  Sidebar: () => null,
}));

const boardActions = vi.hoisted(() => ({
  updateAssignment: vi.fn().mockResolvedValue({ success: true }),
  splitAssignment: vi.fn().mockResolvedValue({ success: true }),
  mergeAssignment: vi.fn().mockResolvedValue({ success: true }),
  copyDayAssignments: vi.fn().mockResolvedValue({ success: true, skipped: 0 }),
  copySiteDayAssignments: vi.fn().mockResolvedValue({ success: true, skipped: 0 }),
  copyWeekAssignments: vi.fn().mockResolvedValue({ success: true }),
  setAvailability: vi.fn().mockResolvedValue({ success: true }),
  clearAvailability: vi.fn().mockResolvedValue({ success: true }),
  clearProjectAssignmentsForWeek: vi.fn().mockResolvedValue({ success: true }),
  setHoliday: vi.fn().mockResolvedValue({ success: true }),
  clearHoliday: vi.fn().mockResolvedValue({ success: true }),
  restoreEmployeeDay: vi.fn().mockResolvedValue({ success: true }),
}));
vi.mock("~/server/actions/board", () => boardActions);

const siteActions = vi.hoisted(() => ({
  setSiteTransition: vi.fn().mockResolvedValue({ success: true }),
}));
vi.mock("~/server/actions/sites", () => siteActions);
vi.mock("~/server/actions/preferences", () => ({
  saveThemePreference: vi.fn().mockResolvedValue({ success: true }),
}));
vi.mock("~/server/actions/errors", () => ({
  reportClientError: vi.fn().mockResolvedValue({ success: true }),
}));
const commentActions = vi.hoisted(() => ({
  listComments: vi.fn().mockResolvedValue([]),
  addComment: vi.fn(),
  deleteComment: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("~/server/actions/comments", () => commentActions);

// ── Fixtures ─────────────────────────────────────────────────────────────────

// Far enough in the future to never become a "past week" relative to the
// real system clock the test runs under — confirmPastEdit() would otherwise
// intercept every mutation below with a confirmation modal instead of
// running it immediately.
const WEEK_START = "2099-01-05T00:00:00.000Z"; // a Monday
const weekDates = getWeekDateMap(WEEK_START);

const selectedWeek: BoardWeek = {
  id: "week-1",
  startDateIso: WEEK_START,
  endDateIso: weekDates.Friday,
  param: toDateParam(WEEK_START),
  label: "5 - 9 Jan 99",
  isCurrent: true,
};

const employees: Employee[] = [
  { id: "e1", name: "Alice", img: null, role: null },
  { id: "e2", name: "Bob", img: null, role: "apprentice" },
];

const site = (id: string, name: string, status: Project["status"] = "active"): Project => ({
  id, name, description: null, status, constructionManagerId: null, constructionManagerName: null,
});
const projects: Project[] = [site("p1", "Site One"), site("p2", "Site Two")];

const baseProps = {
  dbProjects: projects,
  dbEmployees: employees,
  dbAssignments: [] as Assignment[],
  dbAvailability: [] as Availability[],
  dbHolidays: [],
  dbCommentCounts: {},
  weekStatusMap: {} as Record<string, string>,
  selectedWeek,
  weeks: [selectedWeek],
  years: [] as number[],
  projectYears: {} as Record<string, number[]>,
};

const assignment = (employeeId: string, projectId: string, day: keyof typeof weekDates, dayPart: Assignment["dayPart"] = "full_day"): Assignment =>
  ({ employeeId, projectId, date: new Date(weekDates[day]), weekId: "week-1", dayPart });

// ── DOM helpers ──────────────────────────────────────────────────────────────
// Droppables carry @hello-pangea/dnd's `data-rfd-*` attributes: one per
// site/day cell, one for the Available list of the selected day.
const cell = (projectId: string, day: string) =>
  document.querySelector(`[data-rfd-droppable-id="${projectId}-${day}"]`) as HTMLElement;
const pool = () => document.querySelector('[data-rfd-droppable-id^="pool-"]') as HTMLElement;
const popover = () => document.querySelector(".gb-pop") as HTMLElement;
const row = (id: string) => document.querySelector(`[data-row="${id}"]`) as HTMLElement;
// Mirrors the next-intl mock above: text built from t(key, params).
const tp = (key: string, params: Record<string, unknown>) => `${key}:${JSON.stringify(params)}`;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  // Every site row rendered (empty ones aren't folded away) so cells are queryable.
  localStorage.setItem("gridspatch:board-fold-empty", "0");
});

describe("BoardClient — sites view", () => {
  it("lists free people in the Available panel and planned people as chips", () => {
    render(<BoardClient {...baseProps} dbAssignments={[assignment("e1", "p1", "Monday")]} />);
    expect(within(cell("p1", "Monday")).getByText("Alice")).toBeInTheDocument();
    expect(within(pool()).getByText("Bob")).toBeInTheDocument();
    expect(within(pool()).queryByText("Alice")).not.toBeInTheDocument();
  });

  it("starts a drag on a chip, even though the chip is a button", async () => {
    render(<BoardClient {...baseProps} dbAssignments={[assignment("e1", "p1", "Monday")]} />);
    const chip = within(cell("p1", "Monday")).getByText("Alice").closest("button")!;
    chip.focus();
    // Keyboard lift; the library rejects it on interactive elements unless the
    // Draggable opts out of that blocking.
    fireEvent.keyDown(chip, { key: " ", keyCode: 32, code: "Space" });
    await waitFor(() => expect(chip).toHaveClass("dragging"));
    fireEvent.keyDown(chip, { key: "Escape", keyCode: 27, code: "Escape" });
  });

  it("moves a chip through its menu, and undo restores the exact earlier day", async () => {
    const user = userEvent.setup();
    render(<BoardClient {...baseProps} dbAssignments={[assignment("e1", "p1", "Monday")]} />);

    await user.click(within(cell("p1", "Monday")).getByText("Alice"));
    await user.click(within(popover()).getByRole("option", { name: /Site Two/ }));

    expect(boardActions.updateAssignment).toHaveBeenCalledWith("e1", "p2", weekDates.Monday, "week-1", "full_day");
    expect(within(cell("p2", "Monday")).getByText("Alice")).toBeInTheDocument();

    await user.click(within(document.body).getByRole("button", { name: "undo" }));

    expect(within(cell("p1", "Monday")).getByText("Alice")).toBeInTheDocument();
    expect(within(cell("p2", "Monday")).queryByText("Alice")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(boardActions.restoreEmployeeDay).toHaveBeenCalledWith("e1", weekDates.Monday, "week-1", {
        assignments: [{ dayPart: "full_day", projectId: "p1" }],
        absences: [],
      }),
    );
  });

  it("moving only the afternoon splits the day and sends the PM to the picked site", async () => {
    const user = userEvent.setup();
    render(<BoardClient {...baseProps} dbAssignments={[assignment("e1", "p1", "Monday")]} />);

    await user.click(within(cell("p1", "Monday")).getByText("Alice"));
    await user.click(within(popover()).getByRole("button", { name: "pm" }));
    await user.click(within(popover()).getByRole("option", { name: /Site Two/ }));

    await waitFor(() => expect(boardActions.updateAssignment).toHaveBeenCalled());
    expect(boardActions.splitAssignment).toHaveBeenCalledWith("e1", "p1", weekDates.Monday, "week-1");
    expect(boardActions.updateAssignment).toHaveBeenCalledWith("e1", "p2", weekDates.Monday, "week-1", "after_lunch");
    expect(within(cell("p1", "Monday")).getByText("am")).toBeInTheDocument();
    expect(within(cell("p2", "Monday")).getByText("pm")).toBeInTheDocument();
  });

  it("moving only the morning keeps the afternoon on the old site", async () => {
    const user = userEvent.setup();
    render(<BoardClient {...baseProps} dbAssignments={[assignment("e1", "p1", "Monday")]} />);

    await user.click(within(cell("p1", "Monday")).getByText("Alice"));
    await user.click(within(popover()).getByRole("button", { name: "am" }));
    await user.click(within(popover()).getByRole("option", { name: /Site Two/ }));

    await waitFor(() => expect(boardActions.updateAssignment).toHaveBeenCalledWith("e1", "p2", weekDates.Monday, "week-1", "pre_lunch"));
    expect(within(cell("p1", "Monday")).getByText("pm")).toBeInTheDocument();
    expect(within(cell("p2", "Monday")).getByText("am")).toBeInTheDocument();
  });

  it("'Full day' on a half merges in the other half from another site", async () => {
    const user = userEvent.setup();
    render(<BoardClient {...baseProps} dbAssignments={[assignment("e1", "p1", "Monday", "pre_lunch"), assignment("e1", "p2", "Monday", "after_lunch")]} />);

    await user.click(within(cell("p1", "Monday")).getByText("Alice"));
    await user.click(within(popover()).getByRole("button", { name: "fullDay" }));

    await waitFor(() => expect(boardActions.mergeAssignment).toHaveBeenCalledWith("e1", "p1", weekDates.Monday, "week-1"));
    expect(within(cell("p1", "Monday")).getByText("Alice")).toBeInTheDocument();
    expect(within(cell("p1", "Monday")).queryByText("am")).not.toBeInTheDocument();
    expect(within(cell("p2", "Monday")).queryByText("Alice")).not.toBeInTheDocument();
  });

  it("a half moved next to its own other half becomes one full day", async () => {
    const user = userEvent.setup();
    render(
      <BoardClient
        {...baseProps}
        dbAssignments={[assignment("e1", "p1", "Monday", "pre_lunch"), assignment("e1", "p2", "Monday", "after_lunch")]}
      />,
    );

    await user.click(within(cell("p2", "Monday")).getByText("Alice"));
    await user.click(within(popover()).getByRole("option", { name: /Site One/ }));

    expect(boardActions.mergeAssignment).toHaveBeenCalledWith("e1", "p1", weekDates.Monday, "week-1");
    expect(within(cell("p1", "Monday")).getByText("Alice")).toBeInTheDocument();
    expect(within(cell("p1", "Monday")).queryByText("am")).not.toBeInTheDocument();
    expect(within(cell("p2", "Monday")).queryByText("Alice")).not.toBeInTheDocument();
  });

  it("quick icons on a free card: vacation in one click, school only for apprentices", async () => {
    const user = userEvent.setup();
    render(<BoardClient {...baseProps} />);

    expect(within(pool()).queryByRole("button", { name: "Alice: absence_school" })).not.toBeInTheDocument();
    expect(within(pool()).getByRole("button", { name: "Bob: absence_school" })).toBeInTheDocument();

    await user.click(within(pool()).getByRole("button", { name: "Alice: absence_vacation" }));
    expect(boardActions.setAvailability).toHaveBeenCalledWith("e1", weekDates.Monday, "week-1", "vacation", "full_day");
  });

  it("marking a chip sick from its menu persists the absence and lists the person as absent", async () => {
    const user = userEvent.setup();
    render(<BoardClient {...baseProps} dbAssignments={[assignment("e1", "p1", "Monday")]} />);

    await user.click(within(cell("p1", "Monday")).getByText("Alice"));
    await user.click(within(popover()).getByRole("button", { name: "absence_sick" }));

    expect(boardActions.setAvailability).toHaveBeenCalledWith("e1", weekDates.Monday, "week-1", "sick", "full_day");
    expect(within(cell("p1", "Monday")).queryByText("Alice")).not.toBeInTheDocument();
    expect(within(pool()).getByText("absent")).toBeInTheDocument();
    expect(within(pool()).getByText("Alice")).toBeInTheDocument();
  });

  it("selecting people and clicking a cell places them; with 'whole week' every free day", async () => {
    const user = userEvent.setup();
    render(<BoardClient {...baseProps} />);

    await user.click(within(pool()).getByText("Alice"));
    await user.click(cell("p1", "Tuesday"));
    expect(boardActions.updateAssignment).toHaveBeenCalledWith("e1", "p1", weekDates.Tuesday, "week-1", "full_day");

    await user.click(within(pool()).getByText("Bob"));
    await user.click(within(document.body).getByRole("checkbox", { name: "wholeWeek" }));
    await user.click(cell("p2", "Monday"));
    for (const day of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"] as const) {
      expect(boardActions.updateAssignment).toHaveBeenCalledWith("e2", "p2", weekDates[day], "week-1", "full_day");
    }
  });

  it("saves a note for one half only", async () => {
    commentActions.addComment.mockResolvedValue({
      id: "c1", text: "Doctor at 14:00", authorId: "u1", authorName: "Me", createdAtIso: new Date().toISOString(), canDelete: true, dayPart: "after_lunch",
    });
    const user = userEvent.setup();
    render(<BoardClient {...baseProps} dbAssignments={[assignment("e1", "p1", "Monday")]} />);

    await user.click(within(cell("p1", "Monday")).getByText("Alice"));
    await user.click(within(popover()).getByRole("button", { name: "notes" }));
    await user.click(within(popover()).getByRole("button", { name: "pm" }));
    await user.type(within(popover()).getByRole("textbox"), "Doctor at 14:00{Enter}");

    expect(commentActions.addComment).toHaveBeenCalledWith("e1", weekDates.Monday, "Doctor at 14:00", "after_lunch");
    expect(await within(popover()).findByText("Doctor at 14:00")).toBeInTheDocument();
    expect(within(cell("p1", "Monday")).getByTitle(tp("notesCount", { count: 1 }))).toBeInTheDocument();
  });
});

describe("BoardClient — people view", () => {
  it("marks someone sick for the whole week from their name", async () => {
    const user = userEvent.setup();
    render(<BoardClient {...baseProps} dbAssignments={[assignment("e1", "p1", "Monday")]} />);

    await user.click(within(document.body).getByRole("button", { name: "viewPeople" }));
    await user.click(within(row("e1")).getByText("Alice"));
    await user.click(within(popover()).getByRole("button", { name: "sickAllWeek" }));

    for (const day of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"] as const) {
      expect(boardActions.setAvailability).toHaveBeenCalledWith("e1", weekDates[day], "week-1", "sick", "full_day");
    }
    expect(within(row("e1")).getAllByText("absence_sick")).toHaveLength(5);
    expect(document.body).toHaveTextContent(tp("toastWeekAbsent", { name: "Alice", status: "absence_sick", replaced: 1 }));
  });

  it("offers School only to apprentices", async () => {
    const user = userEvent.setup();
    render(<BoardClient {...baseProps} />);
    await user.click(within(document.body).getByRole("button", { name: "viewPeople" }));

    await user.click(within(row("e1")).getByText("Alice"));
    expect(within(popover()).queryByRole("button", { name: "schoolAllWeek" })).not.toBeInTheDocument();
    await user.click(within(row("e2")).getByText("Bob"));
    expect(within(popover()).getByRole("button", { name: "schoolAllWeek" })).toBeInTheDocument();
  });
});

describe("BoardClient — day menu", () => {
  it("copies a day after the site-selection dialog is confirmed", async () => {
    const user = userEvent.setup();
    render(<BoardClient {...baseProps} dbAssignments={[assignment("e1", "p1", "Monday")]} />);

    await user.click(within(document.body).getByRole("button", { name: tp("dayMenu", { day: "Tuesday" }) }));
    await user.click(within(popover()).getByRole("button", { name: "Monday" }));
    expect(document.body).toHaveTextContent("siteCopyTitle");
    await user.click(within(document.body).getByRole("button", { name: "copy" }));

    // The dialog pre-selects every site on the board.
    expect(boardActions.copyDayAssignments).toHaveBeenCalledWith(weekDates.Monday, weekDates.Tuesday, "week-1", ["p1", "p2"]);
    expect(within(cell("p1", "Tuesday")).getByText("Alice")).toBeInTheDocument();
  });

  it("a public holiday clears the day and shows the badge", async () => {
    const user = userEvent.setup();
    render(<BoardClient {...baseProps} dbAssignments={[assignment("e1", "p1", "Monday")]} />);

    await user.click(within(document.body).getByRole("button", { name: tp("dayMenu", { day: "Monday" }) }));
    await user.click(within(popover()).getByRole("button", { name: "setPublicHoliday" }));

    expect(boardActions.setHoliday).toHaveBeenCalledWith(weekDates.Monday, "week-1", "public_holiday", []);
    expect(within(cell("p1", "Monday")).queryByText("Alice")).not.toBeInTheDocument();
    expect(within(document.body).getAllByText("publicHoliday").length).toBeGreaterThan(0);
  });
});

describe("BoardClient — site status", () => {
  it("asks before putting a site with people on hold, then clears them", async () => {
    const user = userEvent.setup();
    render(<BoardClient {...baseProps} dbAssignments={[assignment("e1", "p1", "Monday")]} />);

    await user.click(within(row("p1")).getByText("Site One"));
    await user.click(within(popover()).getByRole("button", { name: "statusName_on_hold" }));
    expect(siteActions.setSiteTransition).not.toHaveBeenCalled();
    expect(document.body).toHaveTextContent("holdTitle");

    await user.click(within(document.body).getByRole("button", { name: "putOnHold" }));
    await waitFor(() => expect(boardActions.clearProjectAssignmentsForWeek).toHaveBeenCalledWith("p1", "week-1"));
    expect(siteActions.setSiteTransition).toHaveBeenCalledWith("p1", selectedWeek.param, "on_hold");
  });

  it("applies a transition straight away when nobody is on the site", async () => {
    const user = userEvent.setup();
    render(<BoardClient {...baseProps} />);

    await user.click(within(row("p2")).getByText("Site Two"));
    await user.click(within(popover()).getByRole("button", { name: "statusName_on_hold" }));
    await waitFor(() => expect(siteActions.setSiteTransition).toHaveBeenCalledWith("p2", selectedWeek.param, "on_hold"));
  });

  it("keeps an on-hold site that still holds people visible, without drop targets", () => {
    render(
      <BoardClient {...baseProps} weekStatusMap={{ p1: "on_hold" }} dbAssignments={[assignment("e1", "p1", "Monday")]} />,
    );
    expect(within(cell("p1", "Monday")).getByText("Alice")).toBeInTheDocument();
    expect(within(row("p1")).getByText("onHoldStillAssigned")).toBeInTheDocument();
  });

  it("folds an empty on-hold site into its own group", () => {
    render(<BoardClient {...baseProps} weekStatusMap={{ p2: "on_hold" }} />);
    expect(row("p2")).toBeNull();
    expect(within(document.body).getByText("groupOnHold")).toBeInTheDocument();
  });
});

describe("BoardClient — copy previous week", () => {
  it("is reachable from the view options and persists on confirm", async () => {
    const priorWeekDates = getWeekDateMap(toDateParam(new Date(new Date(WEEK_START).getTime() - 7 * 86400000)));
    const previousWeek: BoardWeek = {
      id: "week-0",
      startDateIso: priorWeekDates.Monday,
      endDateIso: priorWeekDates.Friday,
      param: toDateParam(priorWeekDates.Monday),
      label: "prior week",
      isCurrent: false,
    };
    const user = userEvent.setup();
    render(<BoardClient {...baseProps} weeks={[selectedWeek, previousWeek]} />);

    await user.click(within(document.body).getByRole("button", { name: "viewOptions" }));
    await user.click(within(document.body).getByRole("button", { name: "copyPrevWeek" }));
    await user.click(within(document.body).getByRole("button", { name: "copy" }));

    await waitFor(() =>
      expect(boardActions.copyWeekAssignments).toHaveBeenCalledWith("week-0", "week-1", previousWeek.startDateIso, selectedWeek.startDateIso),
    );
  });
});

describe("BoardClient — past-week edits", () => {
  // confirmPastEdit() compares selectedWeek.startDateIso against real new Date(),
  // so this fixture must be dated before whenever the test actually runs.
  const pastWeekDates = getWeekDateMap("2020-01-06T00:00:00.000Z");
  const pastWeek: BoardWeek = {
    id: "past-week",
    startDateIso: pastWeekDates.Monday,
    endDateIso: pastWeekDates.Friday,
    param: toDateParam(pastWeekDates.Monday),
    label: "past week",
    isCurrent: false,
  };
  const pastProps = { ...baseProps, selectedWeek: pastWeek, weeks: [pastWeek] };

  it("asks once for a compound edit, then runs all of it", async () => {
    const user = userEvent.setup();
    render(<BoardClient {...pastProps} />);
    await user.click(within(document.body).getByRole("button", { name: "viewPeople" }));
    await user.click(within(row("e1")).getByText("Alice"));
    await user.click(within(popover()).getByRole("button", { name: "vacationAllWeek" }));

    expect(boardActions.setAvailability).not.toHaveBeenCalled();
    expect(document.body).toHaveTextContent("pastWeekTitle");

    await user.click(within(document.body).getByRole("button", { name: "pastWeekConfirm" }));
    expect(boardActions.setAvailability).toHaveBeenCalledTimes(5);
    expect(document.body).not.toHaveTextContent("pastWeekTitle");
  });
});

describe("BoardClient — phone layout", () => {
  const phoneMatchMedia = (query: string) => ({
    matches: query.includes("max-width: 639px"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  });

  it("plans a free person from the Available tab through bottom sheets, no dragging", async () => {
    Object.defineProperty(window, "matchMedia", { value: phoneMatchMedia, configurable: true, writable: true });
    try {
      const user = userEvent.setup();
      render(<BoardClient {...baseProps} />);

      // Fixed layout: day strip, tab bar, no grid.
      expect(document.querySelector(".gb-grid")).toBeNull();
      await user.click(within(document.body).getByRole("button", { name: /available/ }));
      await user.click(within(document.querySelector(".gb-ph-body") as HTMLElement).getByText("Alice"));
      expect(popover()).toHaveClass("sheet");
      await user.click(within(popover()).getByRole("option", { name: /Site Two/ }));

      expect(boardActions.updateAssignment).toHaveBeenCalledWith("e1", "p2", weekDates.Monday, "week-1", "full_day");
    } finally {
      // jsdom has no matchMedia of its own; remove ours so other tests get the desktop layout.
      Reflect.deleteProperty(window, "matchMedia");
    }
  });
});
