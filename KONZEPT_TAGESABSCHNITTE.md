# Konzept: Tag in bis zu 4 Abschnitte teilen

Stand: 13.12.2026 · **Umgesetzt** auf Branch `board-redesign` (noch nicht committet). Die drei Schritte unten wurden in einem Zug gebaut; die alten Tabellen `Assignment`/`Availability` bleiben ein Release lang ungelesen stehen. Getroffene Standardwerte: Arbeitsbeginn 07:00, in den Einstellungen änderbar oder leer (dann nur Dauern); Bedienraster 30 Minuten, gespeichert wird im 15-Minuten-Raster; `hoursPerDay` = Netto-Arbeitszeit ohne Pause. Fragen 3 und 4 unten sind weiter offen.

## Ziel

Heute kennt ein Arbeitstag drei Formen: ganzer Tag, Vormittag, Nachmittag (`DayPart`). Künftig soll ein Tag in **bis zu 4 Abschnitte beliebiger Länge** geteilt werden können, z. B.:

```
07:00 ─────────── 10:00 ──── 11:30 ─────────────── 15:30
│ Kita Lindenweg  │ Bauhof  │ Rosenpark Haus A     │
│ 3 h             │ 1,5 h   │ 4 h                  │
```

Jeder Abschnitt ist genau eins von: **Baustelle**, **krank**, **Urlaub**, **Schule** oder **frei**.

Was gleich bleibt:
- Ganzer Tag und Vormittag/Nachmittag bleiben die häufigsten Fälle und bleiben je ein Klick.
- Drag and drop, Undo, Kopieren und Export funktionieren weiter.

## Entscheidungen im Überblick

| Frage | Vorschlag |
|---|---|
| Wie wird ein Abschnitt gespeichert? | Als Zeitspanne `startMin`–`endMin` in Minuten ab Arbeitsbeginn (0 … Tageslänge) |
| Raster | 30 Minuten (Firmeneinstellung, 15 möglich) |
| Mindestlänge | 1 Rasterschritt |
| Maximum | 4 Abschnitte pro Person und Tag, freie Lücken zählen mit (entschieden 13.12.2026) |
| Tageslänge | `CompanySettings.hoursPerDay` zum Zeitpunkt der Planung |
| Uhrzeiten anzeigen? | Nur wenn ein Arbeitsbeginn eingestellt ist (neue Einstellung, z. B. 07:00), sonst Dauer „3 h“ |
| Tabellen | Eine gemeinsame Tabelle `DaySegment` statt `Assignment` + `Availability` |
| Gleiche Nachbarn | Werden automatisch verschmolzen (verallgemeinert das heutige `mergeDay`) |

## Datenmodell

```prisma
model DaySegment {
  id         String   @id @default(cuid())
  employeeId String
  date       DateTime @db.Date
  weekId     String
  startMin   Int      // 0 = Arbeitsbeginn
  endMin     Int      // > startMin, ≤ Tageslänge in Minuten
  kind       String   // site | sick | vacation | school
  projectId  String?  // nur bei kind = site
  // Relationen zu Employee, Week, Project wie heute bei Assignment

  @@unique([employeeId, date, startMin])
  @@index([weekId, date])
  @@index([projectId, date])
}
```

- **Frei ist kein Datensatz.** Eine Lücke zwischen zwei Abschnitten ist freie Zeit. Ein ganz freier Tag hat keine Zeilen, wie heute.
- **Keine Überlappung.** Die Datenbank erzwingt das selbst, mit einem Exclusion-Constraint in der Migration (rohes SQL, Prisma kann das nicht ausdrücken):
  ```sql
  CREATE EXTENSION IF NOT EXISTS btree_gist;
  ALTER TABLE "DaySegment" ADD CONSTRAINT no_overlap
    EXCLUDE USING gist ("employeeId" WITH =, "date" WITH =, int4range("startMin","endMin") WITH &&);
  ```
  Dazu kommt die übliche Zod-Prüfung in der Action: Raster, Grenzen, höchstens 4 Abschnitte inklusive freier Lücken.
- **Warum Minuten statt Bruchteilen des Tages?** Wird `hoursPerDay` später geändert, bleiben vergangene Tage korrekt: 480 Minuten sind 8 h, egal was heute eingestellt ist. Der Export rechnet direkt mit Minuten / 60 und braucht keine Gewichtung mehr.
- **Warum eine Tabelle statt zwei?** Abwesenheit und Baustelle teilen sich dieselbe Zeitachse. Getrennte Tabellen bräuchten eine Überlappungsprüfung über beide hinweg, die die Datenbank nicht absichern kann. Absenzen haben heute schon dieselben Felder (`employeeId`, `date`, `weekId`, `dayPart`).

### Migration der bestehenden Daten (verlustfrei)

Es gilt W = `hoursPerDay` × 60, also 480.

| heute | wird zu |
|---|---|
| `full_day` | 0 – W |
| `pre_lunch` | 0 – W/2 |
| `after_lunch` | W/2 – W |

`Assignment` und `Availability` bleiben eine Version lang nur lesbar stehen. Danach werden sie entfernt.

### Notizen

`EmployeeDayComment.dayPart` (null / Vormittag / Nachmittag) wird zu einer optionalen Zeitspanne `startMin`/`endMin` (null = ganzer Tag). Eine Notiz erscheint an jedem Abschnitt, der ihre Spanne überschneidet. Vorteil: Notizen hängen nicht an einer Abschnitts-ID, die beim Umplanen verschwindet. Bestehende Halbtags-Notizen werden wie oben umgerechnet.

## Bedienung

### Board, Baustellenansicht

- **Chip:**
  - Ein ganzer Tag sieht aus wie heute.
  - Bei einem Teil des Tages zeigt der Chip statt „VM“/„NM“ die **Dauer** („3 h“). Ist ein Arbeitsbeginn eingestellt, steht im Tooltip die Uhrzeit („07:00–10:00“).
  - Unter dem Namen zeigt ein 2 px hoher Mini-Zeitstrahl, *wo* im Tag der Abschnitt liegt.
- **Verfügbar-Leiste:** Wer teilweise frei ist, erscheint mit der freien Zeit („frei 1,5 h“). Jede zusammenhängende freie Lücke ist eine eigene Karte, so wie heute die halben Tage.

### Der Tages-Editor (neu, im Chip-Menü und in der Personenansicht)

Den Umschalter „Ganzer Tag · Vormittag · Nachmittag“ im Chip-Menü gibt es weiter, er wird zu den **Vorlagen**. Darunter kommt ein Knopf **„Tag aufteilen…“**, der den Editor öffnet:

```
┌───────────────────────────────────────────────────────────┐
│ Max Müller · Mo 14.12.                       8 h geplant  │
│                                                           │
│  07:00        10:00     11:30                    15:30    │
│  ┌──────────────┬─────────┬──────────────────────────┐    │
│  │ Kita Linden… ┃ Bauhof  ┃ Rosenpark Haus A         │    │
│  └──────────────┴─────────┴──────────────────────────┘    │
│           ▲ Griff ziehen = Grenze verschieben (30 min)    │
│                                                           │
│  1  Kita Lindenweg     3 h    [−][+]   ✕                  │
│  2  Bauhof             1,5 h  [−][+]   ✕                  │
│  3  Rosenpark Haus A   4 h    [−][+]   ✕                  │
│  + Abschnitt hinzufügen            (noch 1 möglich)       │
│                                                           │
│  Vorlagen: [Ganzer Tag] [VM/NM] [3 × gleich]              │
└───────────────────────────────────────────────────────────┘
```

- **Grenzen ziehen** auf dem Zeitstrahl rastet im 30-Minuten-Raster ein. Mit der Tastatur verschieben die Pfeiltasten die fokussierte Grenze.
- **„+ Abschnitt“** teilt den längsten Abschnitt in der Mitte. Ab 4 Abschnitten (freie Lücken mitgezählt) ist der Knopf deaktiviert.
- **Klick auf einen Abschnitt** öffnet dieselbe Baustellensuche wie heute, plus Krank / Urlaub / Schule / Frei.
- **✕** gibt die Zeit des Abschnitts an den linken Nachbarn, beim ersten Abschnitt an den rechten.
- **Telefon:** derselbe Editor als Bottom-Sheet, ohne Ziehen, nur mit [−][+]. Das passt zur bisherigen Linie „kein Drag and drop auf dem Telefon“.
- **Speichern** ist eine einzige Bearbeitung (`edit()`): ein Undo-Schritt, eine Abfrage bei vergangenen Wochen und eine Meldung.

### Drag and drop

| Aktion | Ergebnis |
|---|---|
| Freie Karte (z. B. „frei 1,5 h“) auf eine Zelle | Genau diese freie Lücke wird dort geplant |
| Chip auf eine andere Baustelle | Der Abschnitt behält seine Zeitspanne und wechselt nur die Baustelle |
| Chip in die Verfügbar-Leiste | Der Abschnitt wird frei |
| Abschnitt neben gleicher Baustelle | Wird automatisch zu einem Abschnitt verschmolzen |

### Personenansicht

Heute stehen in der Zelle eines Tages zwei Hälften (VM/NM). Künftig steht dort ein **Zeitstrahl mit bis zu 4 farbigen Stücken**. Ein Klick darauf öffnet den Tages-Editor.

## Auswirkungen auf bestehende Teile

| Bereich | Änderung |
|---|---|
| `boardModel.ts` | `EmployeeDayView {full, am, pm}` wird zu `segments: Segment[]`. `dayStats` summiert Minuten statt halber Tage |
| `boardIds.ts` | Die Draggable-ID trägt `startMin` statt `dayPart`. Droppables bleiben pro Baustelle und Tag, die `-pre`/`-post`-Zellen entfallen |
| `restoreEmployeeDay` (Undo) | Der Payload wird zur Liste der Abschnitte. Das Prinzip „ganzen Tag ersetzen“ passt schon heute genau |
| Kopieren (Tag / Woche / Baustelle) | Kopiert Abschnitte 1:1. Die Regel „überspringen, wenn die Person anderswo verplant ist“ gilt pro Zeitspanne |
| Export | Stunden = Minuten / 60 pro Baustelle, Absenzen = Minuten / Tageslänge. `DAY_WEIGHT` entfällt |
| Statistik | Liest Minuten statt `dayPart` |
| Abwesenheit „ganze Woche“ | Bleibt: setzt pro Tag einen Abschnitt 0 – W und ersetzt alles andere |

## Vorgehen in drei Schritten

1. **Datenmodell ohne sichtbare Änderung:**
   - `DaySegment` mit Migration, Constraint und Service-Schicht nach dem Muster von `BoardMutationDb`, mit Tests.
   - Das Board schreibt weiterhin nur ganze und halbe Tage, aber schon in die neue Tabelle.
   - Export und Statistik werden umgestellt.
   - Dabei zeigt sich, ob die Migration auf den echten Daten aufgeht.
2. **Board liest Abschnitte:** Chips mit Dauer und Mini-Zeitstrahl, freie Lücken in der Leiste, Drag and drop mit Zeitspannen. VM/NM bleiben die einzigen Vorlagen.
3. **Tages-Editor:** freie Grenzen, bis zu 4 Abschnitte, Telefon-Variante. Danach werden die alten Tabellen entfernt.

Schritt 1 lohnt sich auch für sich allein, denn danach rechnet der Export mit exakten Minuten.

## Offene Fragen an dich

1. ~~**Uhrzeit oder nur Dauer?**~~ Umgesetzt als Einstellung „Arbeitsbeginn“ (Standard 07:00). Leer = das Board zeigt nur Dauern.
2. ~~**Raster:**~~ Umgesetzt: Editor in 30-Minuten-Schritten, Datenbank und Validierung erlauben 15 Minuten.
3. **Pausen:** `hoursPerDay` gilt als Netto-Arbeitszeit, die Mittagspause liegt *nicht* auf dem Zeitstrahl. Passt das?
4. **Fahrzeit zwischen Baustellen:** soll sie als eigene Art von Abschnitt erfasst werden, oder nicht?
5. ~~**Zählt „frei“ als Abschnitt?**~~ Entschieden: ja, eine freie Lücke ist einer der 4 Abschnitte. So zeigt der Editor nie mehr als 4 Zeilen.
