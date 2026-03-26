import { exec } from "./exec.js";
import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface Device {
  id: string;
  name: string;
  platform: "ios";
  state: "running" | "shutdown";
  runtime: string;
}

interface SimctlDevice {
  udid: string;
  name: string;
  state: string;
  isAvailable: boolean;
}

interface SimctlOutput {
  devices: Record<string, SimctlDevice[]>;
}

export async function listDevices(): Promise<Device[]> {
  const out = await exec("xcrun", ["simctl", "list", "devices", "--json"]);
  const data: SimctlOutput = JSON.parse(out);

  const devices: Device[] = [];
  for (const [runtimeId, sims] of Object.entries(data.devices)) {
    const runtime = runtimeId
      .replace("com.apple.CoreSimulator.SimRuntime.", "")
      .replace(/-(\d)/g, " $1")
      .replace(/-/g, ".");
    for (const sim of sims) {
      if (!sim.isAvailable) continue;
      devices.push({
        id: sim.udid,
        name: sim.name,
        platform: "ios",
        state: sim.state === "Booted" ? "running" : "shutdown",
        runtime,
      });
    }
  }
  return devices;
}

export async function startDevice(id: string): Promise<string> {
  const devices = await listDevices();
  const device = devices.find((d) => d.id === id || d.name === id);
  if (!device) {
    throw new Error(
      `Simulator "${id}" not found. Use list_devices to see available simulators.`
    );
  }
  if (device.state === "running") {
    return `Simulator ${device.name} is already running (${device.id})`;
  }

  await exec("xcrun", ["simctl", "boot", device.id]);
  await exec("open", ["-a", "Simulator", "--args", "-CurrentDeviceUDID", device.id]);
  return `Simulator ${device.name} started (${device.id})`;
}

export async function stopDevice(id: string): Promise<string> {
  const devices = await listDevices();
  const device = devices.find((d) => d.id === id || d.name === id);
  if (!device) {
    throw new Error(`Simulator "${id}" not found`);
  }
  if (device.state === "shutdown") {
    return `Simulator ${device.name} is already stopped`;
  }

  await exec("xcrun", ["simctl", "shutdown", device.id]);
  return `Simulator ${device.name} stopped`;
}

export async function screenshot(id: string): Promise<Buffer> {
  const devices = await listDevices();
  const device = devices.find((d) => d.id === id || d.name === id);
  if (!device || device.state !== "running") {
    throw new Error(`Simulator "${id}" is not running`);
  }

  const tmpPath = join(tmpdir(), `mcp_screenshot_${Date.now()}.png`);
  await exec("xcrun", ["simctl", "io", device.id, "screenshot", tmpPath]);
  const buffer = await readFile(tmpPath);
  await unlink(tmpPath);
  return buffer;
}

// ── Phase 2: Interaction ────────────────────────────────────────────────────

async function resolveRunning(id: string): Promise<Device> {
  const devices = await listDevices();
  const device = devices.find((d) => d.id === id || d.name === id);
  if (!device || device.state !== "running") {
    throw new Error(`iOS simulator "${id}" is not running`);
  }
  return device;
}

async function getSimulatorContentArea(): Promise<{
  x: number;
  y: number;
  width: number;
  height: number;
}> {
  // Get the "group" UI element inside the Simulator window — this is the actual
  // screen content area, excluding title bar and device chrome.
  const out = await exec("osascript", [
    "-e",
    `tell application "System Events" to tell process "Simulator" to get {position, size} of group 1 of window 1`,
  ]);
  const [x, y, width, height] = out.trim().split(", ").map(Number);
  return { x, y, width, height };
}

async function activateSimulator(): Promise<void> {
  await exec("osascript", ["-e", 'tell application "Simulator" to activate']);
  await new Promise((r) => setTimeout(r, 300));
}

export async function tap(id: string, x: number, y: number): Promise<string> {
  await resolveRunning(id);
  await activateSimulator();
  const content = await getSimulatorContentArea();
  // x, y are ratios (0.0–1.0) relative to the screen.
  const absX = content.x + x * content.width;
  const absY = content.y + y * content.height;
  const script = `
    do shell script "/usr/bin/swift -e '
import Cocoa
let src = CGEventSource(stateID: .hidSystemState)
let pos = CGPoint(x: ${absX}, y: ${absY})
let down = CGEvent(mouseEventSource: src, mouseType: .leftMouseDown, mouseCursorPosition: pos, mouseButton: .left)!
let up = CGEvent(mouseEventSource: src, mouseType: .leftMouseUp, mouseCursorPosition: pos, mouseButton: .left)!
down.post(tap: .cghidEventTap)
Thread.sleep(forTimeInterval: 0.05)
up.post(tap: .cghidEventTap)
'"
  `;
  await exec("osascript", ["-e", script]);
  return `Tapped (${x}, ${y})`;
}

export async function swipe(
  id: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  durationMs: number
): Promise<string> {
  await resolveRunning(id);
  await activateSimulator();
  const content = await getSimulatorContentArea();
  // x1, y1, x2, y2 are ratios (0.0–1.0) relative to the screen.
  const steps = Math.max(10, Math.floor(durationMs / 16));
  const sx = content.x + x1 * content.width, sy = content.y + y1 * content.height;
  const ex = content.x + x2 * content.width, ey = content.y + y2 * content.height;
  const script = `
    do shell script "/usr/bin/swift -e '
import Cocoa
let src = CGEventSource(stateID: .hidSystemState)
let sx: Double = ${sx}, sy: Double = ${sy}, ex: Double = ${ex}, ey: Double = ${ey}
let steps = ${steps}
let duration = ${durationMs / 1000}

let down = CGEvent(mouseEventSource: src, mouseType: .leftMouseDown, mouseCursorPosition: CGPoint(x: sx, y: sy), mouseButton: .left)!
down.post(tap: .cghidEventTap)
Thread.sleep(forTimeInterval: 0.05)

for i in 1...steps {
    let t = Double(i) / Double(steps)
    let cx = sx + (ex - sx) * t
    let cy = sy + (ey - sy) * t
    let drag = CGEvent(mouseEventSource: src, mouseType: .leftMouseDragged, mouseCursorPosition: CGPoint(x: cx, y: cy), mouseButton: .left)!
    drag.post(tap: .cghidEventTap)
    Thread.sleep(forTimeInterval: duration / Double(steps))
}

let up = CGEvent(mouseEventSource: src, mouseType: .leftMouseUp, mouseCursorPosition: CGPoint(x: ex, y: ey), mouseButton: .left)!
up.post(tap: .cghidEventTap)
'"
  `;
  await exec("osascript", ["-e", script], 15_000);
  return `Swiped from (${x1}, ${y1}) to (${x2}, ${y2})`;
}

export async function typeText(id: string, text: string): Promise<string> {
  const device = await resolveRunning(id);
  await exec("xcrun", ["simctl", "pbcopy", device.id], undefined, text);
  const script = `
    tell application "Simulator"
      activate
    end tell
    delay 0.2
    tell application "System Events"
      keystroke "v" using command down
    end tell
  `;
  await exec("osascript", ["-e", script]);
  return `Typed "${text}"`;
}

const IOS_HW_BUTTONS: Record<string, string> = {
  home: "home",
  lock: "lock",
  volume_up: "volume-up",
  volume_down: "volume-down",
  siri: "siri",
};

const IOS_KEY_MAP: Record<string, { key: string; modifiers?: string }> = {
  enter: { key: "return" },
  tab: { key: "tab" },
  delete: { key: "delete" },
  escape: { key: "escape" },
  space: { key: "space" },
  up: { key: "up arrow" },
  down: { key: "down arrow" },
  left: { key: "left arrow" },
  right: { key: "right arrow" },
};

export async function pressKey(id: string, key: string): Promise<string> {
  const device = await resolveRunning(id);

  const hwButton = IOS_HW_BUTTONS[key];
  if (hwButton) {
    const menuMap: Record<string, string> = {
      home: "Device > Home",
      lock: "Device > Lock Screen",
      siri: "Device > Siri",
    };
    const menuPath = menuMap[key];
    if (menuPath) {
      const [menu, item] = menuPath.split(" > ");
      const script = `
        tell application "Simulator"
          activate
        end tell
        delay 0.2
        tell application "System Events"
          tell process "Simulator"
            click menu item "${item}" of menu "${menu}" of menu bar 1
          end tell
        end tell
      `;
      await exec("osascript", ["-e", script]);
    }
    return `Pressed key "${key}"`;
  }

  const mapped = IOS_KEY_MAP[key];
  if (mapped) {
    const script = `
      tell application "Simulator"
        activate
      end tell
      delay 0.2
      tell application "System Events"
        key code {${getKeyCode(mapped.key)}}
      end tell
    `;
    await exec("osascript", ["-e", script]);
  } else {
    const script = `
      tell application "Simulator"
        activate
      end tell
      delay 0.2
      tell application "System Events"
        keystroke "${key}"
      end tell
    `;
    await exec("osascript", ["-e", script]);
  }
  return `Pressed key "${key}"`;
}

function getKeyCode(name: string): number {
  const codes: Record<string, number> = {
    "return": 36, tab: 48, delete: 51, escape: 53, space: 49,
    "up arrow": 126, "down arrow": 125, "left arrow": 123, "right arrow": 124,
  };
  return codes[name] ?? 0;
}

// ── Phase 3: Apps ───────────────────────────────────────────────────────────

export async function installApp(id: string, path: string): Promise<string> {
  const device = await resolveRunning(id);
  await exec("xcrun", ["simctl", "install", device.id, path], 120_000);
  return `Installed ${path}`;
}

export async function launchApp(id: string, bundleId: string): Promise<string> {
  const device = await resolveRunning(id);
  await exec("xcrun", ["simctl", "launch", device.id, bundleId]);
  return `Launched ${bundleId}`;
}

export async function listApps(id: string): Promise<string[]> {
  const device = await resolveRunning(id);
  const out = await exec("xcrun", ["simctl", "listapps", device.id]);
  const matches = out.matchAll(/CFBundleIdentifier\s*=\s*"([^"]+)"/g);
  return [...matches].map((m) => m[1]);
}

// ── Phase 4: Advanced ───────────────────────────────────────────────────────

export async function shell(id: string, command: string): Promise<string> {
  const device = await resolveRunning(id);
  const [cmd, ...args] = command.split(" ");
  return await exec("xcrun", ["simctl", "spawn", device.id, cmd, ...args], 60_000);
}

export async function recordScreen(
  id: string,
  durationSec: number,
  outputPath: string
): Promise<string> {
  const device = await resolveRunning(id);
  const { spawn: spawnProcess } = await import("node:child_process");

  return new Promise((resolve, reject) => {
    const child = spawnProcess("xcrun", [
      "simctl", "io", device.id, "recordVideo", "--codec=h264", outputPath,
    ]);

    const timeout = setTimeout(() => {
      child.kill("SIGINT");
    }, durationSec * 1000);

    child.on("close", () => {
      clearTimeout(timeout);
      resolve(`Recorded ${durationSec}s → ${outputPath}`);
    });
    child.on("error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

export async function getLogs(id: string, lines: number): Promise<string> {
  const device = await resolveRunning(id);
  const out = await exec(
    "xcrun",
    ["simctl", "spawn", device.id, "log", "show", "--last", `${Math.ceil(lines / 20)}m`, "--style", "compact"],
    15_000
  );
  const allLines = out.split("\n");
  return allLines.slice(-lines).join("\n");
}
