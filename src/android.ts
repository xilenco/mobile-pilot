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
