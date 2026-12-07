import { JsonRpcErrorCode } from "../../protocol/jsonrpc.js";
import type { GameStatusResult, PingResult, StepSimulationResult } from "../../protocol/methods.js";
import { BridgeRpcError, hasUi, type BridgeState } from "../config.js";
import { getGameDateInfo, type EventRingBuffer } from "../events.js";
import { clamp, executeActionAsync, requireBoolean, requireNumber, requireString } from "../helpers.js";
import { buildParkSummary } from "./park.js";

export function createStatusHandlers(state: BridgeState, events: EventRingBuffer) {
  let activeStepInProgress = false;

  return {
    ping(): PingResult {
      state.requireReadable();
      return {
        ok: true,
        api_version: context.apiVersion,
        game_mode: context.mode,
        paused: context.paused,
        game_speed: context.gameSpeed,
        has_ui: hasUi(),
        bridge: state.getConfig(),
      };
    },

    get_game_status(): GameStatusResult {
      state.requireReadable();
      return {
        game_mode: context.mode,
        paused: context.paused,
        game_speed: context.gameSpeed,
        has_ui: hasUi(),
        date: getGameDateInfo(),
        scenario_status: scenario.status,
        park_rating_warning_days: scenario.parkRatingWarningDays,
        bridge: state.getConfig(),
      };
    },

    set_paused(params: Record<string, unknown>) {
      state.requireTimeControl();
      const paused = requireBoolean(params, "paused");
      context.paused = paused;
      if (typeof params.allow_build_while_paused === "boolean") {
        cheats.buildInPauseMode = params.allow_build_while_paused;
      }
      state.recordActivity({
        method: "set_paused",
        summary: paused ? "Paused game" : "Resumed game",
        ok: true,
      });
      return {
        paused: context.paused,
        build_in_pause_mode: cheats.buildInPauseMode,
      };
    },

    async set_speed(params: Record<string, unknown>) {
      state.requireTimeControl();
      const speed = clamp(Math.trunc(requireNumber(params, "speed")), 1, 8);
      const outcome = await executeActionAsync("gamesetspeed", { speed });
      state.recordActivity({
        method: "set_speed",
        summary: `Speed -> ${speed}`,
        ok: outcome.ok,
      });
      return outcome;
    },

    async step_simulation(params: Record<string, unknown>): Promise<StepSimulationResult> {
      state.requireTimeControl();
      if (activeStepInProgress) {
        throw new BridgeRpcError(JsonRpcErrorCode.Busy, "Another step_simulation call is already in progress.");
      }

      const targetTicks = typeof params.ticks === "number" ? Math.max(1, Math.trunc(params.ticks)) : undefined;
      const targetDays = typeof params.days === "number" ? Math.max(1, Math.trunc(params.days)) : undefined;
      if (targetTicks === undefined && targetDays === undefined) {
        throw new BridgeRpcError(
          JsonRpcErrorCode.InvalidParams,
          "Provide either 'ticks' or 'days' to step_simulation."
        );
      }

      const pauseAfter = params.pause_after !== false;
      const stopOnScenarioEnd = params.stop_on_scenario_end !== false;
      const desiredSpeed =
        typeof params.speed === "number" ? clamp(Math.trunc(params.speed), 1, 8) : undefined;

      const prevSpeed = context.gameSpeed;
      const startEventSeq = events.getLatestSeq();
      const startTicks = date.ticksElapsed;
      activeStepInProgress = true;

      try {
        if (stopOnScenarioEnd && scenario.status !== "inProgress") {
          return {
            ticks_advanced: 0,
            days_advanced: 0,
            paused: context.paused,
            game_speed: context.gameSpeed,
            scenario_status: scenario.status,
            stopped_by_scenario_end: true,
            park_summary: buildParkSummary(),
            events: events.getSince(startEventSeq),
          };
        }

        if (desiredSpeed !== undefined && desiredSpeed !== prevSpeed) {
          await executeActionAsync("gamesetspeed", { speed: desiredSpeed });
        }

        const result = await new Promise<{
          ticksAdvanced: number;
          daysAdvanced: number;
          stoppedByScenarioEnd: boolean;
        }>((resolve) => {
          let daysCount = 0;
          let ticksCount = 0;
          let finished = false;
          let tickSub: IDisposable | null = null;
          let daySub: IDisposable | null = null;

          const finish = (stoppedByScenarioEnd = false) => {
            if (finished) return;
            finished = true;
            if (tickSub) tickSub.dispose();
            if (daySub) daySub.dispose();
            resolve({
              ticksAdvanced: Math.max(ticksCount, date.ticksElapsed - startTicks),
              daysAdvanced: daysCount,
              stoppedByScenarioEnd,
            });
          };

          tickSub = context.subscribe("interval.tick", () => {
            ticksCount++;
            if (stopOnScenarioEnd && scenario.status !== "inProgress") {
              finish(true);
              return;
            }
            if (targetTicks !== undefined && ticksCount >= targetTicks) {
              finish(false);
            }
          });

          daySub = context.subscribe("interval.day", () => {
            daysCount++;
            if (stopOnScenarioEnd && scenario.status !== "inProgress") {
              finish(true);
              return;
            }
            if (targetDays !== undefined && daysCount >= targetDays) {
              finish(false);
            }
          });

          if (context.paused) {
            context.paused = false;
          }
        });

        if (pauseAfter) {
          context.paused = true;
        }
        if (desiredSpeed !== undefined && desiredSpeed !== prevSpeed) {
          await executeActionAsync("gamesetspeed", { speed: prevSpeed });
        }

        const stepEvents = events.getSince(startEventSeq);
        state.recordActivity({
          method: "step_simulation",
          summary: `Stepped ${result.ticksAdvanced}t / ${result.daysAdvanced}d${result.stoppedByScenarioEnd ? ` (${scenario.status})` : ""}`,
          ok: true,
        });

        return {
          ticks_advanced: result.ticksAdvanced,
          days_advanced: result.daysAdvanced,
          paused: context.paused,
          game_speed: context.gameSpeed,
          scenario_status: scenario.status,
          stopped_by_scenario_end: result.stoppedByScenarioEnd,
          park_summary: buildParkSummary(),
          events: stepEvents,
        };
      } finally {
        activeStepInProgress = false;
      }
    },

    save_game(params: Record<string, unknown>) {
      state.requireWritable();
      const filename = requireString(params, "filename");
      context.saveGame({ filename });
      state.recordActivity({
        method: "save_game",
        summary: `Saved ${filename}`,
        ok: true,
      });
      return { saved: true as const, filename };
    },
  };
}
