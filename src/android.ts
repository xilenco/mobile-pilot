import { exec } from "./exec.js";
import { spawn } from "node:child_process";

const ADB = process.env.ANDROID_HOME
  ? `${process.env.ANDROID_HOME}/platform-tools/adb`
  : "adb";

const EMULATOR = process.env.ANDROID_HOME
  ? `${process.env.ANDROID_HOME}/emulator/emulator`
  : "emulator";

export interface Device {
  id: string;
  name: string;
  platform: "android";
  state: "running" | "shutdown";
}

export async function listDevices(): Promise<Device[]> {
  const avds = await listAvds();
  const running = await listRunningEmulators();

  return avds.map((name) => {
    const emulator = running.find((r) => r.avdName === name);
    return {
      id: emulator?.serial ?? name,
      name,
      platform: "android" as const,
      state: emulator ? ("running" as const) : ("shutdown" as const),
    };
  });
}

async function listAvds(): Promise<string[]> {
  const out = await exec(EMULATOR, ["-list-avds"]);
  return out
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

interface RunningEmulator {
  serial: string;
  avdName: string;
}

async function listRunningEmulators(): Promise<RunningEmulator[]> {
  const out = await exec(ADB, ["devices"]);
  const serials = out
    .split("\n")
    .slice(1)
    .map((l) => l.split("\t")[0]?.trim())
    .filter((s) => s && s.startsWith("emulator-"));

  const results: RunningEmulator[] = [];
  for (const serial of serials) {
    try {
      const avdName = (
        await exec(ADB, ["-s", serial, "emu", "avd", "name"])
      )
        .split("\n")[0]
        .trim();
      results.push({ serial, avdName });
    } catch {
      results.push({ serial, avdName: serial });
    }
  }
  return results;
}

export async function startDevice(name: string): Promise<string> {
  const devices = await listDevices();
  const device = devices.find((d) => d.name === name);
  if (device?.state === "running") {
    return `Emulator ${name} is already running (${device.id})`;
  }

  const avds = await listAvds();
  if (!avds.includes(name)) {
    throw new Error(
      `AVD "${name}" not found. Available: ${avds.join(", ") || "none"}`
    );
  }

  const child = spawn(EMULATOR, ["-avd", name, "-no-snapshot-load"], {
    detached: true,
    stdio: "ignore",
  });
  child.unref();

  const serial = await waitForBoot(60_000);
  return `Emulator ${name} started (${serial})`;
}

async function waitForBoot(timeoutMs: number): Promise<string> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const out = await exec(ADB, ["devices"]);
      const line = out.split("\n").find(
        (l) => l.includes("emulator-") && l.includes("device")
      );
      if (line) {
        const serial = line.split("\t")[0].trim();
        const bootComplete = await exec(ADB, [
          "-s",
          serial,
          "shell",
          "getprop",
          "sys.boot_completed",
        ]);
        if (bootComplete.trim() === "1") return serial;
      }
    } catch {
      // not ready yet
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("Emulator boot timed out");
}

export async function stopDevice(id: string): Promise<string> {
  const devices = await listDevices();
  const device = devices.find((d) => d.id === id || d.name === id);
  if (!device) {
    throw new Error(`Device "${id}" not found`);
  }
  if (device.state === "shutdown") {
    return `Emulator ${device.name} is already stopped`;
  }

  await exec(ADB, ["-s", device.id, "emu", "kill"]);
  return `Emulator ${device.name} stopped`;
}

export async function screenshot(id: string): Promise<Buffer> {
  const devices = await listDevices();
  const device = devices.find((d) => d.id === id || d.name === id);
  if (!device || device.state !== "running") {
    throw new Error(`Device "${id}" is not running`);
  }

  const tmpPath = `/sdcard/mcp_screenshot_${Date.now()}.png`;
  await exec(ADB, ["-s", device.id, "shell", "screencap", "-p", tmpPath]);

  const { execFile: execFileCb } = await import("node:child_process");
  const buffer = await new Promise<Buffer>((resolve, reject) => {
    execFileCb(
      ADB,
      ["-s", device.id, "exec-out", "cat", tmpPath],
      { encoding: "buffer" as never, maxBuffer: 10 * 1024 * 1024 },
      (err, stdout) => {
        if (err) reject(err);
        else resolve(stdout as unknown as Buffer);
      }
    );
  });

  await exec(ADB, ["-s", device.id, "shell", "rm", tmpPath]);
  return buffer;
}

// ── Phase 2: Interaction ────────────────────────────────────────────────────

async function resolveRunning(id: string): Promise<Device> {
  const devices = await listDevices();
  const device = devices.find((d) => d.id === id || d.name === id);
  if (!device || device.state !== "running") {
    throw new Error(`Android device "${id}" is not running`);
  }
  return device;
}

async function getScreenSize(serial: string): Promise<{ w: number; h: number }> {
  const out = await exec(ADB, ["-s", serial, "shell", "wm", "size"]);
  const match = out.match(/(\d+)x(\d+)/);
  if (!match) throw new Error("Could not determine screen size");
  return { w: Number(match[1]), h: Number(match[2]) };
}

export async function tap(id: string, x: number, y: number): Promise<string> {
  const device = await resolveRunning(id);
  const screen = await getScreenSize(device.id);
  const px = Math.round(x * screen.w);
  const py = Math.round(y * screen.h);
  await exec(ADB, ["-s", device.id, "shell", "input", "tap", String(px), String(py)]);
  return `Tapped (${x}, ${y}) → pixel (${px}, ${py})`;
}

export async function swipe(
  id: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  durationMs: number
): Promise<string> {
  const device = await resolveRunning(id);
  const screen = await getScreenSize(device.id);
  const px1 = Math.round(x1 * screen.w), py1 = Math.round(y1 * screen.h);
  const px2 = Math.round(x2 * screen.w), py2 = Math.round(y2 * screen.h);
  await exec(ADB, [
    "-s", device.id, "shell", "input", "swipe",
    String(px1), String(py1), String(px2), String(py2), String(durationMs),
  ]);
  return `Swiped (${x1}, ${y1}) → (${x2}, ${y2})`;
}

export async function typeText(id: string, text: string): Promise<string> {
  const device = await resolveRunning(id);
  const escaped = text.replace(/ /g, "%s").replace(/'/g, "\\'");
  await exec(ADB, ["-s", device.id, "shell", "input", "text", escaped]);
  return `Typed "${text}"`;
}

const ANDROID_KEYCODES: Record<string, string> = {
  home: "KEYCODE_HOME",
  back: "KEYCODE_BACK",
  enter: "KEYCODE_ENTER",
  tab: "KEYCODE_TAB",
  delete: "KEYCODE_DEL",
  power: "KEYCODE_POWER",
  volume_up: "KEYCODE_VOLUME_UP",
  volume_down: "KEYCODE_VOLUME_DOWN",
  menu: "KEYCODE_MENU",
  search: "KEYCODE_SEARCH",
  app_switch: "KEYCODE_APP_SWITCH",
};

export async function pressKey(id: string, key: string): Promise<string> {
  const device = await resolveRunning(id);
  const keycode = ANDROID_KEYCODES[key] ?? `KEYCODE_${key.toUpperCase()}`;
  await exec(ADB, ["-s", device.id, "shell", "input", "keyevent", keycode]);
  return `Pressed key "${key}"`;
}

// ── Phase 3: Apps ───────────────────────────────────────────────────────────

export async function installApp(id: string, path: string): Promise<string> {
  const device = await resolveRunning(id);
  await exec(ADB, ["-s", device.id, "install", "-r", path], 120_000);
  return `Installed ${path}`;
}

export async function launchApp(id: string, packageName: string): Promise<string> {
  const device = await resolveRunning(id);
  const out = await exec(ADB, [
    "-s", device.id, "shell", "monkey",
    "-p", packageName, "-c", "android.intent.category.LAUNCHER", "1",
  ]);
  if (out.includes("No activities found")) {
    throw new Error(`Package "${packageName}" not found or has no launcher activity`);
  }
  return `Launched ${packageName}`;
}

export async function listApps(id: string): Promise<string[]> {
  const device = await resolveRunning(id);
  const out = await exec(ADB, ["-s", device.id, "shell", "pm", "list", "packages", "-3"]);
  return out
    .split("\n")
    .map((l) => l.replace("package:", "").trim())
    .filter(Boolean);
}

// ── Phase 4: Advanced ───────────────────────────────────────────────────────

export async function shell(id: string, command: string): Promise<string> {
  const device = await resolveRunning(id);
  return await exec(ADB, ["-s", device.id, "shell", ...command.split(" ")], 60_000);
}

export async function recordScreen(
  id: string,
  durationSec: number,
  outputPath: string
): Promise<string> {
  const device = await resolveRunning(id);
  const remotePath = `/sdcard/mcp_recording_${Date.now()}.mp4`;
  await exec(
    ADB,
    ["-s", device.id, "shell", "screenrecord", "--time-limit", String(durationSec), remotePath],
    (durationSec + 5) * 1000
  );
  await exec(ADB, ["-s", device.id, "pull", remotePath, outputPath]);
  await exec(ADB, ["-s", device.id, "shell", "rm", remotePath]);
  return `Recorded ${durationSec}s → ${outputPath}`;
}

export async function getLogs(id: string, lines: number): Promise<string> {
  const device = await resolveRunning(id);
  return await exec(ADB, ["-s", device.id, "logcat", "-d", "-t", String(lines)], 15_000);
}
