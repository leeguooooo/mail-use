#!/usr/bin/env node
// 把 CLI 打成单文件可执行：esbuild 出一个 CJS bundle，再用 Node 自带的
// Single Executable Applications（SEA）把它注入一份 node 二进制。
//
// 以前用的是 vercel/pkg 5：只支持到 Node 18（已 EOL），项目本身也已停更。SEA 是 Node
// 官方能力，运行时就是构建时跑脚本的那份 node——CI 里由 actions/setup-node 决定
// （见 .github/workflows/release-binaries.yml 的 SHIPPED_NODE）。
//
//   node scripts/build_binary.js [--skip-install] [--skip-tests]
//
// CI 里依赖已装好、测试由单独的 job 跑过一次，所以两个 flag 都会带上。

const child_process = require("child_process");
const fs = require("fs");
const path = require("path");
const { runMcpSmokeTest } = require("./mcp_smoke_test");

// SEA 注入时用的固定哨兵，写死在 node 二进制里（Node 文档给出的值）。
const SEA_FUSE = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";

const SUPPORTED = new Set(["darwin-arm64", "darwin-x64", "linux-x64", "linux-arm64"]);

function run(cmd, args, opts = {}) {
  child_process.execFileSync(cmd, args, { stdio: "inherit", ...opts });
}

function bundle(entry, root, outFile, nodeMajor) {
  const esbuild = require.resolve("esbuild/bin/esbuild", { paths: [root] });
  console.log(`Bundling with esbuild -> ${outFile}`);
  // esbuild 认 exports 映射、会把 ESM 转 CJS（#22：@modelcontextprotocol/sdk 是 ESM + 通配
  // exports）。SEA 的入口脚本里 require 只能加载内置模块，所以 bundle 必须完全自包含——
  // 这一点由下面的 smoke test 真正跑一遍来兜底。
  run(esbuild, [
    entry,
    "--bundle",
    "--platform=node",
    // 显式要求把依赖打进 bundle：esbuild 0.22 曾把 platform=node 的默认改成
    // packages=external（0.23 又改回），默认值再变时 SEA 会在运行时找不到依赖。
    "--packages=bundle",
    `--target=node${nodeMajor}`,
    "--format=cjs",
    `--outfile=${outFile}`,
    "--log-level=warning",
  ]);
  if (!fs.existsSync(outFile)) throw new Error(`esbuild did not produce ${outFile}`);
}

async function buildSea({ bundleFile, outBin, workDir, target, runtime }) {
  const blob = path.join(workDir, "sea-prep.blob");
  const config = path.join(workDir, "sea-config.json");
  fs.writeFileSync(
    config,
    JSON.stringify(
      {
        main: bundleFile,
        output: blob,
        disableExperimentalSEAWarning: true,
        // 预编译的 V8 code cache：启动时省掉 13MB bundle 的解析/编译。
        // V8 缓存绑定平台，跨平台打包时仅嵌入源码。
        useCodeCache: !runtime,
      },
      null,
      2,
    ),
  );
  // 有的发行版（如 Homebrew 的 node）编译时关了 SEA，只打印一句 "Single executable
  // application is disabled." 就退出——换成官方 nodejs.org 构建的 node 即可。
  try {
    run(process.execPath, ["--experimental-sea-config", config]);
  } catch (e) {
    throw new Error(
      `${process.execPath} cannot build a SEA blob (${e.message}). ` +
        "If it printed 'Single executable application is disabled', use an official nodejs.org build of Node.",
      { cause: e },
    );
  }

  fs.rmSync(outBin, { force: true });
  fs.copyFileSync(runtime || process.execPath, outBin);
  fs.chmodSync(outBin, 0o755);

  const darwin = target.startsWith("darwin-");
  // macOS：官方 node 带签名，注入会让签名失效，先剥掉、注入后再 ad-hoc 签回去
  // （arm64 上没有有效签名的 Mach-O 会被内核直接 SIGKILL）。
  if (darwin) run("codesign", ["--remove-signature", outBin]);

  const { inject } = require("postject");
  await inject(outBin, "NODE_SEA_BLOB", fs.readFileSync(blob), {
    sentinelFuse: SEA_FUSE,
    ...(darwin ? { machoSegmentName: "NODE_SEA" } : {}),
  });

  if (darwin) run("codesign", ["--sign", "-", "--force", outBin]);
}

async function main() {
  const argv = new Set(process.argv.slice(2));
  const skipInstall = argv.has("--skip-install");
  const skipTests = argv.has("--skip-tests");

  const runtime = process.env.MAIL_USE_SEA_RUNTIME;
  const target = process.env.MAIL_USE_SEA_TARGET || `${process.platform}-${process.arch}`;
  if (!!runtime !== !!process.env.MAIL_USE_SEA_TARGET) throw new Error("Specify both SEA runtime and target");
  if (!SUPPORTED.has(target)) {
    console.error(`Unsupported platform for binary build: ${target}`);
    process.exit(1);
  }
  const nodeMajor = Number(process.versions.node.split(".")[0]);
  if (nodeMajor < 22) {
    console.error(`SEA build needs Node >= 22 (running ${process.version}); the binary embeds this node.`);
    process.exit(1);
  }

  const root = path.join(__dirname, "..");
  const entry = path.join(root, "packages", "cli", "bin", "mail-use.js");
  const outDir = path.join(root, "dist");
  fs.mkdirSync(outDir, { recursive: true });
  const outBin = path.join(outDir, "mail-use");
  const bundleFile = path.join(outDir, "mail-use.bundle.cjs");

  console.log(`Building mail-use binary: target=${target} node=${process.version} (SEA)`);
  if (!skipInstall) run("pnpm", ["-C", root, "install", "--frozen-lockfile"]);
  if (!skipTests) run("pnpm", ["-C", root, "test"]);

  bundle(entry, root, bundleFile, nodeMajor);
  await buildSea({ bundleFile, outBin, workDir: outDir, target, runtime });
  if (!fs.existsSync(outBin)) throw new Error(`SEA build did not produce ${outBin}`);

  // 真的把二进制跑起来，走一遍 MCP initialize + tools/list 再放行。
  // #22 那种 CI 全绿、发出去才发现起不来的事故，只有端到端启动一次才拦得住。
  if (runtime) return; // package-private.sh checks the target binary.
  const smoke = runMcpSmokeTest(outBin);
  console.log(`MCP smoke test passed: ${smoke.toolCount} tools`);

  // 发布走 GitHub Releases：CI 把 dist/mail-use 打成 tar.gz 挂到 Release 上，
  // install.sh 直接拉。没有 npm 这一环，也就没有 NPM_TOKEN 和 2FA。
  console.log(`Binary ready: ${outBin} (${(fs.statSync(outBin).size / 1048576).toFixed(1)} MB)`);
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(1);
});
