// 서버 전용: 운동 기록을 AI에게 보낼 '숫자 요약'으로 바꾸는 함수들.
// 계산은 전부 여기서 코드로 하고, AI는 이 요약을 해석해서 조언만 써요.

export type SetItem = {
  setNumber?: number;
  weight?: number | string;
  reps?: number | string;
  time?: number | string;
  distance?: number | string;
  completed?: boolean;
};
export type ExerciseItem = {
  name: string;
  category: string;
  isOneArm?: boolean;
  type?: string;
  sets?: SetItem[];
};
export type WorkoutLog = { date: string; title: string; exercises: ExerciseItem[] };
export type DaySchedule = {
  day: string;
  isRest: boolean;
  targetCategories?: string[];
  exercises: { name: string; category: string; isOneArm?: boolean; type?: string }[];
};
export type WeeklyRoutine = { id: string; name: string; schedule: Record<string, DaySchedule> };
export type GymSettings = { goal?: string; experience?: string; daysPerWeek?: number };

export const DAYS = ["월요일", "화요일", "수요일", "목요일", "금요일", "토요일", "일요일"];
const WEEKDAY_KO = ["일", "월", "화", "수", "목", "금", "토"];

// ─── 작은 유틸 ───
const fixCat = (c: string) => (c === "후면어깨" ? "어깨" : c);
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round1 = (n: number) => Math.round(n * 10) / 10;

const toUtc = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
export const addDays = (d: string, n: number) =>
  new Date(toUtc(d) + n * 86400000).toISOString().slice(0, 10);
const diffDays = (a: string, b: string) => Math.round((toUtc(a) - toUtc(b)) / 86400000);
const weekdayOf = (d: string) => WEEKDAY_KO[new Date(toUtc(d)).getUTCDay()];

const doneSets = (ex: ExerciseItem) => (ex.sets ?? []).filter((s) => s.completed !== false);

type Top = { weight: number; reps: number; e1rm: number | null };
const topSet = (ex: ExerciseItem): Top | null => {
  const sets = doneSets(ex);
  if (sets.length === 0) return null;
  const withWeight = sets.filter((s) => num(s.weight) > 0);
  const pool = withWeight.length > 0 ? withWeight : sets;
  const best = [...pool].sort(
    (a, b) => num(b.weight) - num(a.weight) || num(b.reps) - num(a.reps)
  )[0];
  const weight = num(best.weight);
  const reps = num(best.reps);
  const e1rm = weight > 0 && reps >= 1 && reps <= 15 ? round1(weight * (1 + reps / 30)) : null;
  return { weight, reps, e1rm };
};
const topText = (t: Top | null) =>
  !t ? "기록 없음" : t.weight > 0 ? `${t.weight}kg x ${t.reps}회` : `맨몸 ${t.reps}회`;

const exVolume = (ex: ExerciseItem) =>
  ex.type === "weight" || ex.type === undefined
    ? doneSets(ex).reduce((sum, s) => sum + num(s.weight) * num(s.reps), 0)
    : 0;

const sortAsc = (logs: WorkoutLog[]) => [...logs].sort((a, b) => (a.date < b.date ? -1 : 1));

// ─── 주 단위 통계 (0 = 최근 7일, 1 = 그 전 7일 …) ───
function weeklyStats(logs: WorkoutLog[], today: string, weekCount = 4) {
  const weeks = Array.from({ length: weekCount }, (_, w) => ({
    from: addDays(today, -(w * 7 + 6)),
    to: addDays(today, -w * 7),
    days: 0,
    sets: 0,
    volume: 0,
    byCat: {} as Record<string, number>,
  }));
  for (const log of logs) {
    const diff = diffDays(today, log.date);
    if (diff < 0) continue;
    const w = Math.floor(diff / 7);
    if (w >= weekCount) continue;
    weeks[w].days += 1;
    for (const ex of log.exercises ?? []) {
      const n = doneSets(ex).length;
      if (n === 0) continue;
      weeks[w].sets += n;
      weeks[w].volume += exVolume(ex);
      const cat = fixCat(ex.category);
      weeks[w].byCat[cat] = (weeks[w].byCat[cat] ?? 0) + n;
    }
  }
  return weeks;
}

// ─── 종목별 최근 추이 ───
function exerciseTrends(logs: WorkoutLog[], today: string) {
  const since = addDays(today, -55);
  const map = new Map<
    string,
    { name: string; category: string; sessions: { date: string; top: Top }[] }
  >();
  for (const log of sortAsc(logs)) {
    if (log.date > today || log.date < since) continue;
    for (const ex of log.exercises ?? []) {
      const top = topSet(ex);
      if (!top) continue;
      const key = `${ex.name}|${ex.isOneArm ? 1 : 0}`;
      const entry = map.get(key) ?? { name: ex.name, category: fixCat(ex.category), sessions: [] };
      entry.sessions.push({ date: log.date, top });
      map.set(key, entry);
    }
  }
  return [...map.values()]
    .filter((v) => v.sessions.length >= 2)
    .sort((a, b) => b.sessions.length - a.sessions.length)
    .slice(0, 8)
    .map((v) => {
      const shown = v.sessions.slice(-5);
      const first = shown[0].top.e1rm;
      const last = shown[shown.length - 1].top.e1rm;
      return {
        종목: v.name,
        부위: v.category,
        최근8주_세션수: v.sessions.length,
        최근기록: shown.map((s) => `${s.date} ${topText(s.top)}`),
        추정1RM변화: first && last ? `${round1((last / first - 1) * 100)}%` : "계산 불가",
      };
    });
}

const settingsOut = (s: GymSettings) => ({
  목표: s.goal ?? "미설정",
  운동경력: s.experience ?? "미설정",
  희망_주당_운동일수: s.daysPerWeek ?? "미설정",
});

const routineBrief = (r: WeeklyRoutine) => {
  const days = DAYS.map((d) => r.schedule?.[d]).filter(Boolean) as DaySchedule[];
  return {
    이름: r.name,
    계획_운동일수: days.filter((d) => !d.isRest && d.exercises.length > 0).length,
    요일별: DAYS.map((d) => {
      const s = r.schedule?.[d];
      if (!s) return `${d}: 정보 없음`;
      if (s.isRest) return `${d}: 휴식`;
      const cats = [...new Set(s.exercises.map((e) => fixCat(e.category)))];
      return `${d}: ${cats.join("·") || "종목 없음"} (${s.exercises.length}종목)`;
    }),
  };
};

// ─── 1) 주간 리뷰 ───
export function buildWeeklySummary(
  logs: WorkoutLog[],
  routines: WeeklyRoutine[],
  settings: GymSettings,
  today: string
) {
  const weeks = weeklyStats(logs, today, 4);
  if (weeks.every((w) => w.days === 0)) return null;

  const last28 = sortAsc(logs).filter((l) => l.date <= today && diffDays(today, l.date) < 28);
  const dates = last28.map((l) => l.date);
  let maxGap = 0;
  for (let i = 1; i < dates.length; i++) maxGap = Math.max(maxGap, diffDays(dates[i], dates[i - 1]) - 1);
  const lastDate = dates[dates.length - 1];

  return {
    기준일: today,
    사용자설정: settingsOut(settings),
    주간요약: weeks.map((w, i) => ({
      구간: i === 0 ? "최근 7일" : `${i}주 전`,
      기간: `${w.from} ~ ${w.to}`,
      운동일수: w.days,
      총세트: w.sets,
      부위별_세트: w.byCat,
      총볼륨_kg: Math.round(w.volume),
    })),
    종목별_추이: exerciseTrends(logs, today),
    마지막_운동: lastDate ? `${lastDate} (${diffDays(today, lastDate)}일 전)` : null,
    최근28일_운동한날: last28.map((l) => `${l.date}(${weekdayOf(l.date)})`),
    최근28일_최장_연속휴식일: maxGap,
    저장된_루틴: routines.slice(0, 3).map(routineBrief),
  };
}

// ─── 2) 하루 피드백 ───
export function buildDaySummary(
  logs: WorkoutLog[],
  date: string,
  settings: GymSettings
) {
  const log = logs.find((l) => l.date === date);
  if (!log) return null;
  const sorted = sortAsc(logs);
  const byCat: Record<string, number> = {};
  let totalSets = 0;
  let volume = 0;

  const exercises = (log.exercises ?? [])
    .filter((ex) => doneSets(ex).length > 0)
    .map((ex) => {
      const n = doneSets(ex).length;
      totalSets += n;
      volume += exVolume(ex);
      const cat = fixCat(ex.category);
      byCat[cat] = (byCat[cat] ?? 0) + n;

      const prev = [...sorted]
        .reverse()
        .find(
          (l) =>
            l.date < date &&
            (l.exercises ?? []).some(
              (e) => e.name === ex.name && !!e.isOneArm === !!ex.isOneArm && doneSets(e).length > 0
            )
        );
      const prevEx = prev?.exercises.find((e) => e.name === ex.name && !!e.isOneArm === !!ex.isOneArm);
      const top = topSet(ex);
      const prevTop = prevEx ? topSet(prevEx) : null;
      return {
        종목: ex.name,
        부위: cat,
        세트수: n,
        세트별: doneSets(ex).map((s) =>
          num(s.weight) > 0 ? `${num(s.weight)}kg x ${num(s.reps)}` : `맨몸 x ${num(s.reps)}`
        ),
        최고세트: topText(top),
        이전_기록: prev && prevTop ? `${prev.date} ${topText(prevTop)} (${doneSets(prevEx!).length}세트)` : "이전 기록 없음",
        추정1RM_변화: top?.e1rm && prevTop?.e1rm ? `${round1((top.e1rm / prevTop.e1rm - 1) * 100)}%` : "비교 불가",
      };
    });

  const weekCount = sorted.filter((l) => l.date <= date && diffDays(date, l.date) < 7).length;
  return {
    날짜: `${date} (${weekdayOf(date)})`,
    제목: log.title,
    사용자설정: settingsOut(settings),
    총세트: totalSets,
    부위별_세트: byCat,
    총볼륨_kg: Math.round(volume),
    이날_기준_최근7일_운동일수: weekCount,
    종목별: exercises,
  };
}

// ─── 3) 루틴 점검 ───
export function buildRoutineSummary(
  routine: WeeklyRoutine,
  logs: WorkoutLog[],
  settings: GymSettings,
  today: string
) {
  const days = DAYS.map((d) => {
    const s: DaySchedule = routine.schedule?.[d] ?? { day: d, isRest: true, exercises: [] };
    return { d, s };
  });
  const isWorkday = (s: DaySchedule) => !s.isRest && s.exercises.length > 0;
  const workdays = days.filter(({ s }) => isWorkday(s));

  const catDays: Record<string, number> = {};
  const catExercises: Record<string, number> = {};
  for (const { s } of workdays) {
    const cats = new Set<string>();
    for (const e of s.exercises) {
      const c = fixCat(e.category);
      cats.add(c);
      catExercises[c] = (catExercises[c] ?? 0) + 1;
    }
    cats.forEach((c) => (catDays[c] = (catDays[c] ?? 0) + 1));
  }

  // 최근 4주 실제 기록에서 종목당 평균 세트 수 (없으면 3으로 가정)
  const recent = logs.filter((l) => l.date <= today && diffDays(today, l.date) < 28);
  let exCount = 0;
  let setCount = 0;
  for (const l of recent)
    for (const ex of l.exercises ?? []) {
      const n = doneSets(ex).length;
      if (n > 0) {
        exCount += 1;
        setCount += n;
      }
    }
  const avgSets = exCount > 0 ? round1(setCount / exCount) : 3;

  // 연속 운동일 (주가 이어지는 것까지 고려)
  const flags = days.map(({ s }) => isWorkday(s));
  let maxRun = 0;
  if (flags.every(Boolean)) maxRun = 7;
  else {
    let run = 0;
    for (let i = 0; i < 14; i++) {
      if (flags[i % 7]) {
        run += 1;
        maxRun = Math.max(maxRun, run);
      } else run = 0;
    }
  }

  const weeks = weeklyStats(recent, today, 4);
  const actualDaysAvg = round1(weeks.reduce((a, w) => a + w.days, 0) / 4);
  const actualCatAvg: Record<string, number> = {};
  for (const w of weeks)
    for (const [c, n] of Object.entries(w.byCat)) actualCatAvg[c] = (actualCatAvg[c] ?? 0) + n;
  for (const c of Object.keys(actualCatAvg)) actualCatAvg[c] = round1(actualCatAvg[c] / 4);

  return {
    기준일: today,
    사용자설정: settingsOut(settings),
    루틴이름: routine.name,
    요일별: days.map(({ d, s }) => ({
      요일: d,
      휴식: s.isRest,
      선택한_부위: s.targetCategories ?? [],
      종목: s.isRest ? [] : s.exercises.map((e) => `[${fixCat(e.category)}] ${e.name}`),
    })),
    계획_운동일수: workdays.length,
    휴식일수: 7 - workdays.length,
    최대_연속_운동일수: maxRun,
    부위별_주간_운동일수: catDays,
    부위별_주간_종목수: catExercises,
    종목당_평균세트: exCount > 0 ? `${avgSets} (최근 4주 실제 기록 기준)` : "3 (기록이 없어 가정한 값)",
    부위별_추정_주간세트: Object.fromEntries(
      Object.entries(catExercises).map(([c, n]) => [c, Math.round(n * avgSets)])
    ),
    실제_최근4주: { 주평균_운동일수: actualDaysAvg, 부위별_주평균_세트: actualCatAvg },
  };
}