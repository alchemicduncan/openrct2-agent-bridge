import { BridgeState } from "./config.js";
import { EventRingBuffer } from "./events.js";
import { createRouter } from "./router.js";
import { TcpBridgeServer } from "./transport.js";
import { registerAgentBridgeUi } from "./ui.js";

function main(): void {
  const state = new BridgeState();
  const events = new EventRingBuffer(200);
  events.start();

  const router = createRouter(state, events);
  const server = new TcpBridgeServer(state, router);

  // Start or stop TCP listener immediately when user changes mode in the Agent Bridge menu
  state.onModeChange((mode) => {
    if (mode === "disabled") {
      server.stop();
    } else if (!server.isListening()) {
      server.start();
    }
  });

  if (state.getConfig().mode !== "disabled") {
    server.start();
  }

  // Register title-screen toolbox menu item and in-game map menu item (GUI mode only)
  registerAgentBridgeUi(state);
}

registerPlugin({
  name: "OpenRCT2 Agent Bridge",
  version: "0.1.0",
  authors: ["rct-experiments"],
  type: "intransient",
  licence: "MIT",
  minApiVersion: 114,
  targetApiVersion: 127,
  main,
});
