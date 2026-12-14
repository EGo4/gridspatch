// prisma/seed-demo.ts
//
// Demo data for trying the board at realistic size: 5 site managers, 48 sites
// (4 on hold, with status history), 40 people (6 apprentices) and three planned weeks — the current
// one and the two after it — with half days, sick days, vacation, school days,
// notes and the Christmas holidays.
//
//   npm run db:seed:demo
//
// Safe to run again: managers, sites and people are matched by email/name and
// reused; the demo people's assignments, absences and notes in those three
// weeks are replaced. Nothing else in the database is touched. Writes go
// through the plain client, so they don't land in the audit log.

import { PrismaClient, type Employee, type Project, type User } from "@prisma/client";

const prisma = new PrismaClient();
const DAY_MS = 24 * 60 * 60 * 1000;

const MANAGERS = [
  { name: "Sabine Keller", email: "sabine.keller@demo.invalid" },
  { name: "Jörg Brandt", email: "joerg.brandt@demo.invalid" },
  { name: "Aylin Demir", email: "aylin.demir@demo.invalid" },
  { name: "Thomas Richter", email: "thomas.richter@demo.invalid" },
  { name: "Nina Hoffmann", email: "nina.hoffmann@demo.invalid" },
];

const SITE_NAMES = [
  "Kita Lindenweg – Neubau", "Wohnpark Mühlbach BA 2", "Rathaus Nord – Sanierung", "Grundschule Am Hang – Anbau",
  "Ärztehaus Bahnhofstraße", "Lagerhalle Gewerbepark Ost", "MFH Gartenstraße 12", "Brücke B27 – Instandsetzung",
  "Feuerwache Süd", "Sporthalle Realschule", "Pflegeheim Sonnenhof", "Bürogebäude Hafenkante",
  "Tiefgarage Marktplatz", "EFH Familie Becker", "EFH Familie Yılmaz", "Reihenhäuser Ahornweg (6 WE)",
  "Supermarkt Westring", "Klärwerk – Faulturm", "St. Martin – Dachstuhl", "Hotel Seeblick – Umbau",
  "Studentenwohnheim Campus 3", "Autohaus Krämer", "Bauhof Stadtwerke", "Hallenbad – Technikraum",
  "Altbau Lessingstraße 4", "Gymnasium – Mensa", "Polizeirevier Mitte", "Logistikzentrum A7",
  "Rosenpark Haus A", "Rosenpark Haus B", "Bahnhof – Unterführung", "Kindergarten Sternschnuppe",
  "Rechenzentrum Nordpark", "Stadthalle – Brandschutz", "Musikschule – Fassade", "Pfarrhaus Kirchplatz",
  "Seniorenwohnen Lindenhof", "Bäckerei Huber – Filiale", "Werkhalle Metallbau Roth", "Parkhaus Klinikum",
  "Jugendzentrum Ost", "Turnhalle TV 1886", "Stadtbibliothek – Aufzug", "Wasserturm – Sanierung",
  "Feuerwehrhaus Nord", "MFH Bergstraße 7", "Praxis Dr. Albers", "Gewerbehof Kanalstraße",
];
const ON_HOLD = new Set([7, 19, 33, 44]);

const PEOPLE = [
  "Max Müller", "Ali Yılmaz", "Hans Weber", "Lisa Schmidt", "Paul Krüger", "Peter Klein", "Sarah Wagner", "Jonas Becker",
  "Leon Fischer", "Mia Hofmann", "Lukas Schulz", "Emre Kaya", "Tim Braun", "Finn Zimmermann", "Nico Hartmann", "Jan Schröder",
  "David Neumann", "Felix Lange", "Marco Rossi", "Kevin Schwarz", "Dennis Wolf", "Tobias König", "Stefan Krause", "Andreas Lehmann",
  "Michael Huber", "Sven Kaiser", "Christian Fuchs", "Florian Peters", "Daniel Scholz", "Mehmet Arslan", "Piotr Nowak", "Ivan Petrović",
  "Julia Vogel", "Robin Jung", "Marvin Keller", "Elias Roth", "Noah Frank", "Ben Berger", "Luca Bauer", "Moritz Graf",
];
const APPRENTICES = new Set(["Robin Jung", "Elias Roth", "Noah Frank", "Ben Berger", "Luca Bauer", "Moritz Graf"]);

// Notes on the first demo week: [person index, day 0–4, half or null, author index, text]
const NOTES: Array<[number, number, "pre_lunch" | "after_lunch" | null, number, string]> = [
  [0, 0, null, 0, "Bring the scaffold key from the depot."],
  [0, 0, "after_lunch", 3, "Afternoon: help unload the crane delivery."],
  [3, 1, "after_lunch", 1, "14:00 meeting with the architect on site."],
  [10, 0, "pre_lunch", 2, "Start 6:30, concrete pour."],
  [7, 2, null, 4, "Collect the delivery note for the windows."],
  [21, 3, null, 4, "Van 3 is in the workshop, take van 5."],
  [14, 4, "after_lunch", 0, "Leaves at 13:00, doctor."],
];

function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const utcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const weekStartOf = (d: Date) => {
  const day = utcDay(d);
  const dow = day.getUTCDay();
  return new Date(day.getTime() + (dow === 0 ? -6 : 1 - dow) * DAY_MS);
};
const initialsOf = (name: string) => {
  const parts = name.split(" ");
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
};

const DAY_MINUTES = 8 * 60;
type Half = { kind: "site"; projectId: string } | { kind: "absent"; status: "sick" | "vacation" | "school" } | null;

async function main() {
  // People: managers (users without a login), sites, employees.
  const managers: User[] = [];
  for (const m of MANAGERS) {
    managers.push(
      await prisma.user.upsert({
        where: { email: m.email },
        update: {},
        create: { name: m.name, email: m.email, role: "construction_manager" },
      }),
    );
  }

  const sites: Project[] = [];
  for (const [i, name] of SITE_NAMES.entries()) {
    const status = ON_HOLD.has(i) ? "on_hold" : "active";
    const manager = managers[(i * 3) % managers.length]!;
    const existing = await prisma.project.findFirst({ where: { name } });
    sites.push(
      existing
        ? await prisma.project.update({ where: { id: existing.id }, data: { status, constructionManagerId: manager.id } })
        : await prisma.project.create({ data: { name, status, constructionManagerId: manager.id } }),
    );
  }

  const people: Employee[] = [];
  for (const name of PEOPLE) {
    const role = APPRENTICES.has(name) ? "apprentice" : "staff";
    const existing = await prisma.employee.findFirst({ where: { name } });
    people.push(
      existing
        ? await prisma.employee.update({ where: { id: existing.id }, data: { role } })
        : await prisma.employee.create({ data: { name, initials: initialsOf(name), role } }),
    );
  }
  const personIds = people.map((p) => p.id);

  // Three weeks from the current one.
  const firstWeek = weekStartOf(new Date());
  const currentKey = firstWeek.toISOString().slice(0, 10);

  // Christmas: company holiday on the 24th, public holidays on the 25th/26th.
  const year = firstWeek.getUTCFullYear();
  const holidays: Array<[Date, string]> = [
    [new Date(Date.UTC(year, 11, 24)), "company_holiday"],
    [new Date(Date.UTC(year, 11, 25)), "public_holiday"],
    [new Date(Date.UTC(year, 11, 26)), "public_holiday"],
  ];
  for (const [date, type] of holidays) {
    await prisma.holiday.upsert({ where: { date }, update: {}, create: { date, type } });
  }
  const holidayDates = new Set(holidays.map(([d]) => d.toISOString().slice(0, 10)));

  // The board reads a site's status for the shown week from its transitions
  // (no transition = "planned" = hidden), so record them: active since four
  // weeks ago, and the on-hold ones paused from the current week on.
  const activeSince = new Date(firstWeek.getTime() - 28 * DAY_MS);
  for (const s of sites) {
    const steps: Array<[Date, string]> = [[activeSince, "active"]];
    if (s.status === "on_hold") steps.push([firstWeek, "on_hold"]);
    for (const [weekStartDate, status] of steps) {
      await prisma.projectStatusTransition.upsert({
        where: { projectId_weekStartDate: { projectId: s.id, weekStartDate } },
        update: { status },
        create: { projectId: s.id, weekStartDate, status },
      });
    }
  }

  const active = sites.filter((s) => s.status === "active");
  let assignments = 0, absences = 0, notes = 0;

  for (let w = 0; w < 3; w++) {
    const R = rng(5117 + w * 101);
    const shuffle = <T,>(a: T[]) => {
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(R() * (i + 1));
        [a[i], a[j]] = [a[j]!, a[i]!];
      }
      return a;
    };
    const startDate = new Date(firstWeek.getTime() + w * 7 * DAY_MS);
    const endDate = new Date(startDate.getTime() + 4 * DAY_MS);
    const week = await prisma.week.upsert({
      where: { startDate },
      update: {},
      create: { startDate, endDate, isCurrent: startDate.toISOString().slice(0, 10) === currentKey },
    });

    await prisma.daySegment.deleteMany({ where: { weekId: week.id, employeeId: { in: personIds } } });
    await prisma.employeeDayComment.deleteMany({
      where: { employeeId: { in: personIds }, date: { gte: startDate, lte: endDate } },
    });

    // Same shape as the prototype: ~30 staffed sites, each person has a home site,
    // some half days split across two sites, a few sick runs, a lighter Friday.
    const staffed = shuffle([...active]).slice(0, 30);
    const homes = staffed.slice(0, 24);
    // Segments in minutes from the start of an 8-hour day (see src/lib/daySegments.ts).
    const segmentRows: Array<{ employeeId: string; date: Date; weekId: string; startMin: number; endMin: number; kind: string; projectId: string | null }> = [];
    const push = (employeeId: string, date: Date, startMin: number, endMin: number, half: Exclude<Half, null>) =>
      segmentRows.push({
        employeeId, date, weekId: week.id, startMin, endMin,
        kind: half.kind === "site" ? "site" : half.status,
        projectId: half.kind === "site" ? half.projectId : null,
      });

    people.forEach((p, idx) => {
      const home = homes[(idx * 5 + w * 3) % homes.length]!.id;
      let sickCarry = false;
      for (let d = 0; d < 5; d++) {
        const date = new Date(startDate.getTime() + d * DAY_MS);
        const iso = date.toISOString().slice(0, 10);
        const site = (projectId: string): Half => ({ kind: "site", projectId });
        const absent = (status: "sick" | "vacation" | "school"): Half => ({ kind: "absent", status });
        let am: Half, pm: Half;

        if (holidayDates.has(iso)) continue;
        if ((w === 0 && idx === 5) || (w === 1 && idx === 18 && d >= 3) || (w === 2 && idx === 9)) {
          am = pm = absent("vacation");
        } else if (APPRENTICES.has(p.name) && d === 2 && idx % 2 === 1) {
          am = pm = absent("school");
        } else if (w === 0 && idx === 12 && d === 1) {
          am = absent("sick");
          pm = site(home);
        } else if (sickCarry && R() < 0.6) {
          am = pm = absent("sick");
        } else {
          sickCarry = false;
          const other = staffed[Math.floor(R() * staffed.length)]!.id;
          const fri = d === 4 ? 0.2 : 0;
          const r = R();
          if (r < 0.035) { sickCarry = true; am = pm = absent("sick"); }
          else if (r < 0.1 + fri) { am = pm = null; }
          else if (r < 0.15 + fri) { am = site(home); pm = null; }
          else if (r < 0.19 + fri) {
            // A day in three parts: 3 h home, 1.5 h elsewhere, the rest home again… or free.
            push(p.id, date, 0, 180, site(home)!);
            push(p.id, date, 180, 270, site(other)!);
            if (R() < 0.7) push(p.id, date, 270, DAY_MINUTES, site(staffed[(idx + d) % staffed.length]!.id)!);
            continue;
          }
          else if (r < 0.22 + fri) { am = site(home); pm = site(other); }
          else if (r < 0.3 + fri) { am = pm = site(other); }
          else { am = pm = site(home); }
        }

        const same = am !== null && JSON.stringify(am) === JSON.stringify(pm);
        if (same) push(p.id, date, 0, DAY_MINUTES, am!);
        else {
          if (am) push(p.id, date, 0, DAY_MINUTES / 2, am);
          if (pm) push(p.id, date, DAY_MINUTES / 2, DAY_MINUTES, pm);
        }
      }
    });

    await prisma.daySegment.createMany({ data: segmentRows });
    assignments += segmentRows.filter((r) => r.kind === "site").length;
    absences += segmentRows.filter((r) => r.kind !== "site").length;

    if (w === 0) {
      const noteRows = NOTES.map(([person, day, half, author, text]) => ({
        employeeId: people[person]!.id,
        date: new Date(startDate.getTime() + day * DAY_MS),
        startMin: half === null ? null : half === "pre_lunch" ? 0 : DAY_MINUTES / 2,
        endMin: half === null ? null : half === "pre_lunch" ? DAY_MINUTES / 2 : DAY_MINUTES,
        authorId: managers[author]!.id,
        text,
      }));
      await prisma.employeeDayComment.createMany({ data: noteRows });
      notes += noteRows.length;
    }
  }

  console.log(
    `Demo data: ${managers.length} site managers, ${sites.length} sites, ${people.length} people, ` +
      `${assignments} assignments, ${absences} absences, ${notes} notes over 3 weeks from ${currentKey}.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
