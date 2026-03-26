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
