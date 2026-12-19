import { useEffect } from 'react';
import { playAlertTone } from '../utils/alertTone';

// Falls and requests older than this still appear in the lists,
// but they no longer ring.
const ALARM_WINDOW_MS = 24 * 60 * 60 * 1000;
const REPEAT_MS = 4000;

// The database stores times in UTC without a timezone marker
export function isWithinAlarmWindow(value) {
  if (!value) return false;
  const iso = /[Zz]|[+-]\d{2}:\d{2}$/.test(value) ? value : value.replace(' ', 'T') + 'Z';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return false;
  return Date.now() - date.getTime() < ALARM_WINDOW_MS;
}

// Plays the tone now and every few seconds while `active` is true.
// When `active` becomes false (for example, after acknowledgement), it stops.
export default function useRepeatingAlarm(active) {
  useEffect(() => {
    if (!active) return undefined;

    playAlertTone();
    const timer = setInterval(playAlertTone, REPEAT_MS);
    return () => clearInterval(timer);
  }, [active]);
}