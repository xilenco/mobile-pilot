import { execFile, spawn } from "node:child_process";

export function exec(
  cmd: string,
  args: string[],
  timeout = 30_000,
  stdin?: string
): Promise<string> {
  if (stdin !== undefined) {
    return new Promise((resolve, reject) => {
      const child = spawn(cmd, args, { timeout });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
      child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
      child.on("close", (code) => {
        if (code !== 0) {
          reject(new Error(`${cmd} ${args.join(" ")} failed: ${stderr}`));
        } else {
          resolve(stdout);
        }
      });
      child.on("error", reject);
      child.stdin.write(stdin);
      child.stdin.end();
    });
  }

  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(`${cmd} ${args.join(" ")} failed: ${stderr || err.message}`));
      } else {
        resolve(stdout);
      }
    });
  });
}
