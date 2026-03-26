#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import * as android from "./android.js";
import * as ios from "./ios.js";

const server = new McpServer({
  name: "mobile-pilot",
  version: "0.1.0",
});

// ── list_devices ──────────────────────────────────────────────────────────────

server.tool(
  "list_devices",
  "List available Android emulators and iOS simulators with their current state",
  {
    platform: z
      .enum(["android", "ios", "all"])
      .default("all")
      .describe("Filter by platform"),
  },
  async ({ platform }) => {
    const results: Array<android.Device | ios.Device> = [];

    if (platform === "android" || platform === "all") {
      try {
        results.push(...(await android.listDevices()));
      } catch (e) {
        results.push(); // silently skip if adb unavailable
      }
    }

    if (platform === "ios" || platform === "all") {
      try {
        results.push(...(await ios.listDevices()));
      } catch (e) {
        // silently skip if simctl unavailable
      }
    }

    if (results.length === 0) {
      return {
        content: [{ type: "text", text: "No devices found." }],
      };
    }

    const lines = results.map(
      (d) =>
        `[${d.platform}] ${d.name} (${d.id}) — ${d.state}${
          "runtime" in d ? ` (${d.runtime})` : ""
        }`
    );

    return {
      content: [{ type: "text", text: lines.join("\n") }],
    };
  }
);

// ── start_device ──────────────────────────────────────────────────────────────

server.tool(
  "start_device",
  "Start an Android emulator or iOS simulator",
  {
    platform: z.enum(["android", "ios"]).describe("Target platform"),
    device: z
      .string()
      .describe("Device name (AVD name for Android, device name or UDID for iOS)"),
  },
  async ({ platform, device }) => {
    const msg =
      platform === "android"
        ? await android.startDevice(device)
        : await ios.startDevice(device);

    return { content: [{ type: "text", text: msg }] };
  }
);

// ── stop_device ───────────────────────────────────────────────────────────────

server.tool(
  "stop_device",
  "Stop a running Android emulator or iOS simulator",
  {
    platform: z.enum(["android", "ios"]).describe("Target platform"),
    device: z
      .string()
      .describe("Device ID or name"),
  },
  async ({ platform, device }) => {
    const msg =
      platform === "android"
        ? await android.stopDevice(device)
        : await ios.stopDevice(device);

    return { content: [{ type: "text", text: msg }] };
  }
);

// ── screenshot ────────────────────────────────────────────────────────────────

server.tool(
  "screenshot",
  "Capture a screenshot from a running Android emulator or iOS simulator",
  {
    platform: z.enum(["android", "ios"]).describe("Target platform"),
    device: z
      .string()
      .describe("Device ID or name"),
  },
  async ({ platform, device }) => {
    const buffer =
      platform === "android"
        ? await android.screenshot(device)
        : await ios.screenshot(device);

    return {
      content: [
        {
          type: "image",
          data: buffer.toString("base64"),
          mimeType: "image/png",
        },
      ],
    };
  }
);

// ── Start server ──────────────────────────────────────────────────────────────

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
