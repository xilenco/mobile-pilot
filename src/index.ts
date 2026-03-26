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

// ── tap ───────────────────────────────────────────────────────────────────────

server.tool(
  "tap",
  "Tap at a position on a running device. Coordinates are ratios from 0.0 to 1.0 relative to the screen (0,0 = top-left, 1,1 = bottom-right).",
  {
    platform: z.enum(["android", "ios"]).describe("Target platform"),
    device: z.string().describe("Device ID or name"),
    x: z.number().min(0).max(1).describe("X position as ratio (0.0 = left, 1.0 = right)"),
    y: z.number().min(0).max(1).describe("Y position as ratio (0.0 = top, 1.0 = bottom)"),
  },
  async ({ platform, device, x, y }) => {
    const msg =
      platform === "android"
        ? await android.tap(device, x, y)
        : await ios.tap(device, x, y);
    return { content: [{ type: "text", text: msg }] };
  }
);

// ── swipe ─────────────────────────────────────────────────────────────────────

server.tool(
  "swipe",
  "Swipe on a running device. Coordinates are ratios from 0.0 to 1.0 relative to the screen (0,0 = top-left, 1,1 = bottom-right).",
  {
    platform: z.enum(["android", "ios"]).describe("Target platform"),
    device: z.string().describe("Device ID or name"),
    x1: z.number().min(0).max(1).describe("Start X ratio (0.0 = left, 1.0 = right)"),
    y1: z.number().min(0).max(1).describe("Start Y ratio (0.0 = top, 1.0 = bottom)"),
    x2: z.number().min(0).max(1).describe("End X ratio"),
    y2: z.number().min(0).max(1).describe("End Y ratio"),
    duration_ms: z.number().default(300).describe("Swipe duration in milliseconds"),
  },
  async ({ platform, device, x1, y1, x2, y2, duration_ms }) => {
    const msg =
      platform === "android"
        ? await android.swipe(device, x1, y1, x2, y2, duration_ms)
        : await ios.swipe(device, x1, y1, x2, y2, duration_ms);
    return { content: [{ type: "text", text: msg }] };
  }
);

// ── type_text ─────────────────────────────────────────────────────────────────

server.tool(
  "type_text",
  "Type text on a running device (device must have a focused text field)",
  {
    platform: z.enum(["android", "ios"]).describe("Target platform"),
    device: z.string().describe("Device ID or name"),
    text: z.string().describe("Text to type"),
  },
  async ({ platform, device, text }) => {
    const msg =
      platform === "android"
        ? await android.typeText(device, text)
        : await ios.typeText(device, text);
    return { content: [{ type: "text", text: msg }] };
  }
);

// ── press_key ─────────────────────────────────────────────────────────────────

server.tool(
  "press_key",
  "Press a hardware or system key on a running device. Android keys: home, back, enter, tab, delete, power, volume_up, volume_down, menu, app_switch. iOS keys: home, lock, volume_up, volume_down, siri.",
  {
    platform: z.enum(["android", "ios"]).describe("Target platform"),
    device: z.string().describe("Device ID or name"),
    key: z.string().describe("Key name (e.g. home, back, enter, volume_up)"),
  },
  async ({ platform, device, key }) => {
    const msg =
      platform === "android"
        ? await android.pressKey(device, key)
        : await ios.pressKey(device, key);
    return { content: [{ type: "text", text: msg }] };
  }
);

// ── install_app ───────────────────────────────────────────────────────────────

server.tool(
  "install_app",
  "Install an app on a running device (APK for Android, .app for iOS simulator)",
  {
    platform: z.enum(["android", "ios"]).describe("Target platform"),
    device: z.string().describe("Device ID or name"),
    path: z.string().describe("Absolute path to the APK (Android) or .app bundle (iOS)"),
  },
  async ({ platform, device, path }) => {
    const msg =
      platform === "android"
        ? await android.installApp(device, path)
        : await ios.installApp(device, path);
    return { content: [{ type: "text", text: msg }] };
  }
);

// ── launch_app ────────────────────────────────────────────────────────────────

server.tool(
  "launch_app",
  "Launch an installed app on a running device by package name (Android) or bundle ID (iOS)",
  {
    platform: z.enum(["android", "ios"]).describe("Target platform"),
    device: z.string().describe("Device ID or name"),
    app_id: z.string().describe("Package name (Android) or bundle ID (iOS)"),
  },
  async ({ platform, device, app_id }) => {
    const msg =
      platform === "android"
        ? await android.launchApp(device, app_id)
        : await ios.launchApp(device, app_id);
    return { content: [{ type: "text", text: msg }] };
  }
);

// ── list_apps ─────────────────────────────────────────────────────────────────

server.tool(
  "list_apps",
  "List installed apps on a running device (third-party apps for Android, all apps for iOS)",
  {
    platform: z.enum(["android", "ios"]).describe("Target platform"),
    device: z.string().describe("Device ID or name"),
  },
  async ({ platform, device }) => {
    const apps =
      platform === "android"
        ? await android.listApps(device)
        : await ios.listApps(device);

    if (apps.length === 0) {
      return { content: [{ type: "text", text: "No apps installed." }] };
    }
    return { content: [{ type: "text", text: apps.join("\n") }] };
  }
);

// ── shell ─────────────────────────────────────────────────────────────────────

server.tool(
  "shell",
  "Run a shell command on a device (adb shell for Android, simctl spawn for iOS)",
  {
    platform: z.enum(["android", "ios"]).describe("Target platform"),
    device: z.string().describe("Device ID or name"),
    command: z.string().describe("Command to execute on the device"),
  },
  async ({ platform, device, command }) => {
    const out =
      platform === "android"
        ? await android.shell(device, command)
        : await ios.shell(device, command);
    return { content: [{ type: "text", text: out || "(no output)" }] };
  }
);

// ── record_screen ─────────────────────────────────────────────────────────────

server.tool(
  "record_screen",
  "Record the device screen for a given duration and save to a file",
  {
    platform: z.enum(["android", "ios"]).describe("Target platform"),
    device: z.string().describe("Device ID or name"),
    duration_sec: z.number().min(1).max(180).default(10).describe("Recording duration in seconds"),
    output_path: z.string().describe("Absolute path to save the video file (.mp4)"),
  },
  async ({ platform, device, duration_sec, output_path }) => {
    const msg =
      platform === "android"
        ? await android.recordScreen(device, duration_sec, output_path)
        : await ios.recordScreen(device, duration_sec, output_path);
    return { content: [{ type: "text", text: msg }] };
  }
);

// ── get_logs ──────────────────────────────────────────────────────────────────

server.tool(
  "get_logs",
  "Get recent device logs (logcat for Android, unified log for iOS)",
  {
    platform: z.enum(["android", "ios"]).describe("Target platform"),
    device: z.string().describe("Device ID or name"),
    lines: z.number().default(100).describe("Number of log lines to retrieve"),
  },
  async ({ platform, device, lines }) => {
    const out =
      platform === "android"
        ? await android.getLogs(device, lines)
        : await ios.getLogs(device, lines);
    return { content: [{ type: "text", text: out || "(no logs)" }] };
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
