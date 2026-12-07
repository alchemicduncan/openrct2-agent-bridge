import type { GameDateInfo, GameEventRecord } from "../protocol/methods.js";

export function getGameDateInfo(): GameDateInfo {
  return {
    year: date.year,
    month: date.month,
    day: date.day,
    ticks_elapsed: date.ticksElapsed,
    months_elapsed: date.monthsElapsed,
    month_progress: date.monthProgress,
  };
}

export class EventRingBuffer {
  private events: GameEventRecord[] = [];
  private nextSeq = 1;
  private readonly maxSize: number;
  private lastScenarioStatus: string = "";
  private disposables: IDisposable[] = [];

  constructor(maxSize = 200) {
    this.maxSize = maxSize;
  }

  start(): void {
    this.lastScenarioStatus = safeScenarioStatus();

    this.disposables.push(
      context.subscribe("ride.breakdown", (e) => {
        this.push("ride.breakdown", {
          ride_id: e.rideId,
          breakdown_reason: e.breakdownReason,
        });
      })
    );

    this.disposables.push(
      context.subscribe("vehicle.crash", (e) => {
        this.push("vehicle.crash", {
          vehicle_id: e.id,
          crash_into_type: e.crashIntoType,
        });
      })
    );

    this.disposables.push(
      context.subscribe("map.changed", () => {
        this.lastScenarioStatus = safeScenarioStatus();
        this.push("map.changed", {
          game_mode: context.mode,
          scenario_name: safeScenarioName(),
          park_name: safeParkName(),
        });
      })
    );

    this.disposables.push(
      context.subscribe("interval.day", () => {
        const currentStatus = safeScenarioStatus();
        if (currentStatus !== this.lastScenarioStatus) {
          this.push("scenario.status_changed", {
            previous_status: this.lastScenarioStatus,
            status: currentStatus,
          });
          this.lastScenarioStatus = currentStatus;
        }
      })
    );
  }

  stop(): void {
    for (const d of this.disposables) {
      try {
        d.dispose();
      } catch {
        // ignore dispose errors on plugin stop
      }
    }
    this.disposables = [];
  }

  push(type: string, data: Record<string, unknown>): GameEventRecord {
    const record: GameEventRecord = {
      seq: this.nextSeq++,
      type,
      timestamp_ms: Date.now(),
      date: getGameDateInfo(),
      data,
    };
    this.events.push(record);
    if (this.events.length > this.maxSize) {
      this.events.shift();
    }
    return record;
  }

  getLatestSeq(): number {
    return this.nextSeq - 1;
  }

  getSince(sinceSeq = 0, limit = 100): GameEventRecord[] {
    const filtered = this.events.filter((e) => e.seq > sinceSeq);
    if (filtered.length > limit) {
      return filtered.slice(filtered.length - limit);
    }
    return filtered;
  }
}

function safeScenarioStatus(): string {
  try {
    return scenario.status;
  } catch {
    return "unknown";
  }
}

function safeScenarioName(): string {
  try {
    return scenario.name;
  } catch {
    return "";
  }
}

function safeParkName(): string {
  try {
    return park.name;
  } catch {
    return "";
  }
}
