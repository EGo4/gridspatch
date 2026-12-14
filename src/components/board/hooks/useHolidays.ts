// src/components/board/hooks/useHolidays.ts
//
// Public/company holiday state and persistence for the board. A holiday
// clears the whole day for everyone; a company holiday additionally puts
// everyone on vacation for the whole day.

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { DayName } from "~/lib/constants";
import type { Employee, Holiday, HolidayType } from "~/types";
import { setHoliday as persistHoliday, clearHoliday as unpersistHoliday } from "~/server/actions/board";
import { planKey, type Plan } from "../boardModel";

type UseHolidaysArgs = {
  dbHolidays: Holiday[];
  dbEmployees: Employee[];
  weekDates: Record<DayName, string>;
  weekId: string;
  dayLen: number;
  enqueue: (label: string, run: () => Promise<unknown>) => void;
  planRef: React.MutableRefObject<Plan>;
  setPlan: (plan: Plan) => void;
};

export function useHolidays({ dbHolidays, dbEmployees, weekDates, weekId, dayLen, enqueue, planRef, setPlan }: UseHolidaysArgs) {
  const router = useRouter();

  const [holidays, setHolidays] = useState<Record<string, HolidayType>>(() => {
    const map: Record<string, HolidayType> = {};
    for (const h of dbHolidays) map[h.dateIso] = h.type;
    return map;
  });

  const getHolidayType = (day: string): HolidayType | null => {
    const dateIso = weekDates[day as DayName];
    return dateIso ? (holidays[dateIso] ?? null) : null;
  };
  const isPublicHoliday = (day: string) => getHolidayType(day) === "public_holiday";

  const clearDay = (day: string): Plan => {
    const next = { ...planRef.current };
    for (const key of Object.keys(next)) if (key.endsWith(`|${day}`)) delete next[key];
    return next;
  };

  const applyHoliday = (day: string, type: HolidayType) => {
    const dateIso = weekDates[day as DayName];
    if (!dateIso) return;
    setHolidays((prev) => ({ ...prev, [dateIso]: type }));
    const next = clearDay(day);
    if (type === "company_holiday") {
      for (const emp of dbEmployees) next[planKey(emp.id, day)] = [{ startMin: 0, endMin: dayLen, kind: "vacation", projectId: null }];
    }
    setPlan(next);
    const employeeIds = type === "company_holiday" ? dbEmployees.map((e) => e.id) : [];
    enqueue("setHoliday", () => persistHoliday(dateIso, weekId, type, employeeIds).then(() => router.refresh()));
  };

  const removeHoliday = (day: string) => {
    const dateIso = weekDates[day as DayName];
    if (!dateIso) return;
    const previousType = holidays[dateIso];
    if (!previousType) return;
    setHolidays((prev) => { const next = { ...prev }; delete next[dateIso]; return next; });
    if (previousType === "company_holiday") setPlan(clearDay(day));
    enqueue("clearHoliday", () => unpersistHoliday(dateIso, previousType).then(() => router.refresh()));
  };

  return { holidays, getHolidayType, isPublicHoliday, applyHoliday, removeHoliday };
}
