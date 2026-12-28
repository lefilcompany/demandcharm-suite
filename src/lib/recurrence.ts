// Próxima execução de uma demanda recorrente. Função pura, usada pela tela e pelo MCP.

export function calculateNextRunDate(
  frequency: string,
  startDate: string,
  weekdays?: number[],
  dayOfMonth?: number | null
): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const start = new Date(startDate + "T00:00:00");

  // If start_date is in the future or today, use it directly (or find first matching day)
  if (start >= today) {
    if ((frequency === "weekly" || frequency === "biweekly") && weekdays && weekdays.length > 0) {
      const d = new Date(start);
      // Find first matching weekday from start_date
      for (let i = 0; i < 7; i++) {
        if (weekdays.includes(d.getDay())) {
          return formatDate(adjustToBusinessDay(d));
        }
        d.setDate(d.getDate() + 1);
      }
    }
    return formatDate(adjustToBusinessDay(start));
  }

  // If start_date is today or past, next run is tomorrow or next matching day
  if (frequency === "daily") {
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    return formatDate(adjustToBusinessDay(tomorrow));
  }

  if (frequency === "weekly" && weekdays && weekdays.length > 0) {
    const d = new Date(today);
    d.setDate(d.getDate() + 1); // start from tomorrow
    for (let i = 0; i < 7; i++) {
      if (weekdays.includes(d.getDay())) {
        return formatDate(adjustToBusinessDay(d));
      }
      d.setDate(d.getDate() + 1);
    }
  }

  if (frequency === "biweekly") {
    // Biweekly: 2 weeks from start_date, find matching weekday
    const d = new Date(today);
    d.setDate(d.getDate() + 1); // start from tomorrow
    
    if (weekdays && weekdays.length > 0) {
      // Calculate weeks elapsed since start_date to align to the 2-week cycle
      const startMs = start.getTime();
      const diffMs = d.getTime() - startMs;
      const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
      const diffWeeks = Math.floor(diffDays / 7);
      const weeksUntilNextCycle = diffWeeks % 2 === 0 ? 0 : 1;
      
      // Jump to the start of the next valid 2-week cycle
      const cycleStart = new Date(d);
      if (weeksUntilNextCycle > 0) {
        cycleStart.setDate(cycleStart.getDate() + (7 * weeksUntilNextCycle) - (cycleStart.getDay() || 7) + 1);
      }
      
      // Find first matching weekday in the cycle week
      for (let i = 0; i < 14; i++) {
        const candidate = new Date(cycleStart);
        candidate.setDate(candidate.getDate() + i);
        if (candidate > today && weekdays.includes(candidate.getDay())) {
          return formatDate(adjustToBusinessDay(candidate));
        }
      }
    }
    
    // Fallback: just add 14 days from start or today
    const next = new Date(today);
    next.setDate(next.getDate() + 14);
    return formatDate(adjustToBusinessDay(next));
  }

  if (frequency === "monthly") {
    const day = dayOfMonth || start.getDate();
    const nextMonth = new Date(today.getFullYear(), today.getMonth() + 1, Math.min(day, 28));
    return formatDate(adjustToBusinessDay(nextMonth));
  }

  if (frequency === "yearly") {
    // Next run: same month/day as start_date, next year (or this year if still ahead)
    const anchorMonth = start.getMonth();
    const anchorDay = Math.min(start.getDate(), 28);
    let candidate = new Date(today.getFullYear(), anchorMonth, anchorDay);
    if (candidate <= today) {
      candidate = new Date(today.getFullYear() + 1, anchorMonth, anchorDay);
    }
    return formatDate(adjustToBusinessDay(candidate));
  }

  // Fallback
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  return formatDate(adjustToBusinessDay(tomorrow));
}

function adjustToBusinessDay(date: Date): Date {
  const d = new Date(date);
  const dayOfWeek = d.getDay();
  if (dayOfWeek === 0) d.setDate(d.getDate() + 1); // Sunday -> Monday
  if (dayOfWeek === 6) d.setDate(d.getDate() + 2); // Saturday -> Monday
  return d;
}

function formatDate(date: Date): string {
  return date.toISOString().split("T")[0];
}
