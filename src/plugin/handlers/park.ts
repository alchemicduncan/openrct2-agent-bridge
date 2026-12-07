import {
  ExpenditureTypes,
  MarketingCampaignCode,
  ParkParameterCode,
  ResearchCategoryBit,
  tileToWorld,
  type MarketingCampaignName,
  type ResearchCategoryName,
} from "../../protocol/constants.js";
import { JsonRpcErrorCode } from "../../protocol/jsonrpc.js";
import type {
  FinancesResult,
  ParkSummaryResult,
  ResearchItemInfo,
  ResearchResult,
} from "../../protocol/methods.js";
import { BridgeRpcError, type BridgeState } from "../config.js";
import { getGameDateInfo } from "../events.js";
import { executeActionAsync, requireBoolean, requireNumber, requireString } from "../helpers.js";

function mapResearchItem(item: ResearchItem): ResearchItemInfo {
  if (item.type === "ride") {
    let name: string | undefined;
    try {
      const obj = objectManager.getObject("ride", item.object);
      name = obj?.name;
    } catch {
      // ignore unloaded object
    }
    return {
      type: item.type,
      category: item.category,
      object_index: item.object,
      ride_type: item.rideType,
      name,
    };
  }
  let name: string | undefined;
  try {
    const obj = objectManager.getObject("scenery_group", item.object);
    name = obj?.name;
  } catch {
    // ignore
  }
  return {
    type: item.type,
    category: item.category,
    object_index: item.object,
    name,
  };
}

export function buildParkSummary(): ParkSummaryResult {
  const messages = (park.messages ?? []).slice(0, 15).map((m) => ({
    type: m.type,
    text: m.text,
    month: m.month,
    day: m.day,
    tick_count: m.tickCount,
    is_archived: m.isArchived,
  }));

  const staffCount = map.getAllEntities("staff").length;

  return {
    park_name: park.name,
    scenario_name: scenario.name,
    scenario_details: scenario.details,
    scenario_status: scenario.status,
    objective: {
      type: scenario.objective.type,
      guests: scenario.objective.guests,
      year: scenario.objective.year,
      length: scenario.objective.length,
      excitement: scenario.objective.excitement,
      park_value: scenario.objective.parkValue,
      monthly_income: scenario.objective.monthlyIncome,
    },
    date: getGameDateInfo(),
    cash: park.cash,
    bank_loan: park.bankLoan,
    max_bank_loan: park.maxBankLoan,
    park_rating: park.rating,
    guests: park.guests,
    suggested_guest_maximum: park.suggestedGuestMaximum,
    entrance_fee: park.entranceFee,
    park_value: park.value,
    company_value: park.companyValue,
    park_size: park.parkSize,
    is_open: park.getFlag("open"),
    no_money: park.getFlag("noMoney"),
    free_park_entry: park.getFlag("freeParkEntry"),
    unlock_all_prices: park.getFlag("unlockAllPrices"),
    num_rides: map.numRides,
    num_staff: staffCount,
    weather: {
      current: climate.current.weather,
      temperature: climate.current.temperature,
      next: climate.future.weather,
      next_temperature: climate.future.temperature,
    },
    recent_messages: messages,
  };
}

export function createParkHandlers(state: BridgeState) {
  return {
    get_park_summary(): ParkSummaryResult {
      state.requireReadable();
      return buildParkSummary();
    },

    get_finances(): FinancesResult {
      state.requireReadable();
      const monthly_expenditure: Record<string, number[]> = {};
      for (const expType of ExpenditureTypes) {
        try {
          monthly_expenditure[expType] = park.getMonthlyExpenditure(expType);
        } catch {
          monthly_expenditure[expType] = [];
        }
      }
      return {
        cash: park.cash,
        bank_loan: park.bankLoan,
        max_bank_loan: park.maxBankLoan,
        park_value: park.value,
        company_value: park.companyValue,
        total_admissions: park.totalAdmissions,
        total_income_from_admissions: park.totalIncomeFromAdmissions,
        monthly_expenditure,
      };
    },

    get_research(): ResearchResult {
      state.requireReadable();
      const r = park.research;
      const invented = r.inventedItems.map(mapResearchItem);
      const uninvented = r.uninventedItems.map(mapResearchItem);
      return {
        funding: r.funding,
        priorities: r.priorities.slice(),
        stage: r.stage,
        progress: r.progress,
        expected_month: r.expectedMonth,
        expected_day: r.expectedDay,
        last_researched_item: r.lastResearchedItem ? mapResearchItem(r.lastResearchedItem) : null,
        expected_item: r.expectedItem ? mapResearchItem(r.expectedItem) : null,
        invented_count: invented.length,
        uninvented_count: uninvented.length,
        invented_items: invented,
        uninvented_items: uninvented,
      };
    },

    async set_park_open(params: Record<string, unknown>) {
      state.requireWritable();
      const open = requireBoolean(params, "open");
      const outcome = await executeActionAsync("parksetparameter", {
        parameter: open ? ParkParameterCode.open : ParkParameterCode.close,
        value: 0,
      });
      state.recordActivity({
        method: "set_park_open",
        summary: open ? "Opened park" : "Closed park",
        ok: outcome.ok,
      });
      return outcome;
    },

    async set_entrance_fee(params: Record<string, unknown>) {
      state.requireWritable();
      const fee = Math.trunc(requireNumber(params, "fee"));
      const outcome = await executeActionAsync("parksetentrancefee", { value: fee });
      state.recordActivity({
        method: "set_entrance_fee",
        summary: `Entrance fee -> ${fee}`,
        ok: outcome.ok,
      });
      return outcome;
    },

    async set_loan(params: Record<string, unknown>) {
      state.requireWritable();
      const amount = Math.trunc(requireNumber(params, "amount"));
      const outcome = await executeActionAsync("parksetloan", { value: amount });
      state.recordActivity({
        method: "set_loan",
        summary: `Loan -> ${amount}`,
        ok: outcome.ok,
      });
      return outcome;
    },

    async set_research(params: Record<string, unknown>) {
      state.requireWritable();
      const funding = Math.trunc(requireNumber(params, "funding"));
      const rawPriorities = params.priorities;
      if (!Array.isArray(rawPriorities)) {
        throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, "'priorities' must be an array of category names");
      }
      let priorityMask = 0;
      for (const p of rawPriorities) {
        const bit = ResearchCategoryBit[p as ResearchCategoryName];
        if (!bit) {
          throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Unknown research category: '${String(p)}'`);
        }
        priorityMask |= bit;
      }
      const outcome = await executeActionAsync("parksetresearchfunding", {
        priorities: priorityMask,
        fundingAmount: funding,
      });
      state.recordActivity({
        method: "set_research",
        summary: `Funding=${funding} [${rawPriorities.join(",")}]`,
        ok: outcome.ok,
      });
      return outcome;
    },

    async start_marketing(params: Record<string, unknown>) {
      state.requireWritable();
      const campaignType = requireString(params, "campaign_type") as MarketingCampaignName;
      const code = MarketingCampaignCode[campaignType];
      if (code === undefined) {
        throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Unknown marketing campaign_type: '${campaignType}'`);
      }
      const item = typeof params.item === "number" ? Math.trunc(params.item) : 0;
      const durationWeeks = Math.trunc(requireNumber(params, "duration_weeks"));
      const outcome = await executeActionAsync("parkmarketing", {
        type: code,
        item,
        duration: durationWeeks,
      });
      state.recordActivity({
        method: "start_marketing",
        summary: `${campaignType} (${durationWeeks}w)`,
        ok: outcome.ok,
      });
      return outcome;
    },

    async buy_land(params: Record<string, unknown>) {
      state.requireWritable();
      const x1 = Math.trunc(requireNumber(params, "x1"));
      const y1 = Math.trunc(requireNumber(params, "y1"));
      const x2 = Math.trunc(requireNumber(params, "x2"));
      const y2 = Math.trunc(requireNumber(params, "y2"));
      const w1 = tileToWorld(Math.min(x1, x2), Math.min(y1, y2));
      const w2 = tileToWorld(Math.max(x1, x2), Math.max(y1, y2));
      const outcome = await executeActionAsync("landbuyrights", {
        x1: w1.x,
        y1: w1.y,
        x2: w2.x,
        y2: w2.y,
        setting: 0, // buy land
      });
      state.recordActivity({
        method: "buy_land",
        summary: `Buy land (${x1},${y1})-(${x2},${y2})`,
        ok: outcome.ok,
        tile_x: Math.floor((x1 + x2) / 2),
        tile_y: Math.floor((y1 + y2) / 2),
      });
      return outcome;
    },

    async set_park_name(params: Record<string, unknown>) {
      state.requireWritable();
      const name = typeof params.name === "string" ? params.name.trim() : "";
      if (!name) {
        throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, "Parameter 'name' must be a non-empty string");
      }
      const outcome = await executeActionAsync("parksetname", { name });
      state.recordActivity({
        method: "set_park_name",
        summary: `Park named '${name}'`,
        ok: outcome.ok,
      });
      return outcome;
    },

    async buy_construction_rights(params: Record<string, unknown>) {
      state.requireWritable();
      const x1 = Math.trunc(requireNumber(params, "x1"));
      const y1 = Math.trunc(requireNumber(params, "y1"));
      const x2 = Math.trunc(requireNumber(params, "x2"));
      const y2 = Math.trunc(requireNumber(params, "y2"));
      const w1 = tileToWorld(Math.min(x1, x2), Math.min(y1, y2));
      const w2 = tileToWorld(Math.max(x1, x2), Math.max(y1, y2));
      const outcome = await executeActionAsync("landbuyrights", {
        x1: w1.x,
        y1: w1.y,
        x2: w2.x,
        y2: w2.y,
        setting: 1, // buy construction rights
      });
      state.recordActivity({
        method: "buy_construction_rights",
        summary: `Buy construction rights (${x1},${y1})-(${x2},${y2})`,
        ok: outcome.ok,
        tile_x: Math.floor((x1 + x2) / 2),
        tile_y: Math.floor((y1 + y2) / 2),
      });
      return outcome;
    },
  };
}
