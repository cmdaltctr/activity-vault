// Pure data shaping for the Time in Zones tab (Garmin Connect Heart Rate Zones).
import type { HrZones } from '../../../ipc/bindings/HrZones';
import { formatClock } from '../../../shared/lib/units';

type ZoneBarVariant = 'error' | 'warning' | 'success' | 'accent' | 'neutral';

interface HrZoneRow {
  zone: number;
  label: string;
  name: string;
  rangeLabel: string;
  seconds: number;
  duration: string;
  percent: number;
  percentLabel: string;
  variant: ZoneBarVariant;
}

interface HrZonesView {
  rows: HrZoneRow[];
  sourceNote: string | null;
}

const ZONE_META: Record<number, { name: string; variant: ZoneBarVariant }> = {
  5: { name: 'Maximum', variant: 'error' },
  4: { name: 'Threshold', variant: 'warning' },
  3: { name: 'Aerobic', variant: 'success' },
  2: { name: 'Easy', variant: 'accent' },
  1: { name: 'Warm Up', variant: 'neutral' },
};

const whole = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });

/** Builds descending Zone 5 to Zone 1 rows and an optional computed-source note. */
export function buildHrZonesView(hrZones: HrZones | null): HrZonesView | null {
  if (hrZones === null || hrZones.zones.length === 0) return null;

  const totalSeconds = hrZones.zones.reduce((sum, z) => sum + Math.max(0, z.seconds), 0);
  const rows = [...hrZones.zones]
    .sort((a, b) => b.zone - a.zone)
    .map((z): HrZoneRow => {
      const meta = ZONE_META[z.zone] ?? { name: `Zone ${String(z.zone)}`, variant: 'neutral' };
      const seconds = Math.max(0, z.seconds);
      const percent = totalSeconds > 0 ? Math.round((seconds / totalSeconds) * 100) : 0;
      const rangeLabel =
        z.zone === 5 || z.maxBpm === null
          ? `> ${whole.format(z.minBpm)} bpm · ${meta.name}`
          : `${whole.format(z.minBpm)} – ${whole.format(z.maxBpm)} bpm · ${meta.name}`;
      return {
        zone: z.zone,
        label: `Zone ${String(z.zone)}`,
        name: meta.name,
        rangeLabel,
        seconds,
        duration: formatClock(seconds),
        percent,
        percentLabel: `${String(percent)}%`,
        variant: meta.variant,
      };
    });

  const sourceNote =
    hrZones.source === 'computed'
      ? hrZones.maxHeartRate !== null
        ? `Estimated from recorded heart rate using max HR ${whole.format(hrZones.maxHeartRate)} bpm`
        : 'Estimated from recorded heart rate'
      : null;

  return { rows, sourceNote };
}
