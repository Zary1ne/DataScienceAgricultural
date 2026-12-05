import { spawn } from "node:child_process";
import fs from "node:fs";

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const targetUrl = process.argv[2] || "http://127.0.0.1:5173/twin/studio";
const outFile = process.argv[3] || "D:\\AgriculturalTest\\.screenshots\\twin_studio_glb.png";
const waitMs = Number(process.argv[4] || 14000);
const width = 1600;
const height = 1000;
const deviceScaleFactor = Number(process.argv[8] || 1);
const userDir = "C:\\Users\\66920\\AppData\\Local\\Temp\\dsh-chrome-shot";

fs.rmSync(userDir, { recursive: true, force: true });
fs.mkdirSync("D:\\AgriculturalTest\\.screenshots", { recursive: true });

const chrome = spawn(CHROME, [
  "--headless=new",
  "--remote-debugging-port=9223",
  `--user-data-dir=${userDir}`,
  `--window-size=${width},${height}`,
  "--no-first-run",
  "--no-default-browser-check",
  "--enable-unsafe-swiftshader",
  "--disable-features=Translate",
  "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let targets = null;
for (let attempt = 0; attempt < 60; attempt += 1) {
  try {
    targets = await (await fetch("http://127.0.0.1:9223/json")).json();
    break;
  } catch {
    await sleep(250);
  }
}
if (!targets) throw new Error("Chrome DevTools did not start");
const page = targets.find((item) => item.type === "page");
if (!page) throw new Error("No page target");

const ws = new WebSocket(page.webSocketDebuggerUrl);
let nextId = 0;
const pending = new Map();
const consoleLines = [];
ws.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(JSON.stringify(message.error)));
    else resolve(message.result);
    return;
  }
  if (message.method === "Runtime.consoleAPICalled") {
    const text = message.params.args.map((arg) => arg.value ?? arg.description ?? "").join(" ");
    consoleLines.push(`[${message.params.type}] ${text}`);
  }
  if (message.method === "Runtime.exceptionThrown") {
    consoleLines.push(`[exception] ${message.params.exceptionDetails.text} ${message.params.exceptionDetails.exception?.description ?? ""}`);
  }
});
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve, { once: true });
  ws.addEventListener("error", reject, { once: true });
});

function send(method, params = {}) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", {
  width,
  height,
  deviceScaleFactor,
  mobile: false,
});

await send("Page.navigate", { url: "http://127.0.0.1:5173/login" });
await sleep(2500);
await send("Runtime.evaluate", {
  expression: `localStorage.setItem("agri_user", JSON.stringify({token:"dev-preview",user:{id:1,name:"演示用户",email:"user@demo.com",role:"user"}}));`,
});
await send("Page.navigate", { url: targetUrl });
await sleep(5000);
const labels = await send("Runtime.evaluate", {
  expression: `[...document.querySelectorAll("button")].map((b) => b.textContent.trim()).join(" | ")`,
  returnByValue: true,
});
console.log("BUTTONS", labels.result?.value);
await send("Runtime.evaluate", {
  expression: `(() => {
    const buttons = [...document.querySelectorAll("button")];
    const enter = buttons.find((el) => el.textContent.includes("进入") && el.textContent.includes("产区"));
    if (enter) enter.click();
    return enter ? enter.textContent.trim() : "no-enter";
  })()`,
  returnByValue: true,
}).then((result) => console.log("CLICK_ENTER", JSON.stringify(result.result?.value)));
await sleep(2500);
await send("Runtime.evaluate", {
  expression: `(() => {
    const ranges = [...document.querySelectorAll("input[type=range]")];
    const range = ranges.find((el) => Number(el.max) === 25) || ranges[0];
    if (!range) return "no-range";
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(range, "12");
    range.dispatchEvent(new Event("input", { bubbles: true }));
    range.dispatchEvent(new Event("change", { bubbles: true }));
    return "range=" + range.value + " ranges=" + ranges.length;
  })()`,
  returnByValue: true,
}).then((result) => console.log("SET_RANGE", JSON.stringify(result.result?.value)));
await sleep(800);
await send("Runtime.evaluate", {
  expression: `(() => {
    const button = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "生成场景");
    if (button && !button.disabled) button.click();
    return button ? (button.disabled ? "disabled" : "clicked") : "no-generate";
  })()`,
  returnByValue: true,
}).then((result) => console.log("CLICK_GENERATE", JSON.stringify(result.result?.value)));
await sleep(1500);
await send("Runtime.evaluate", {
  expression: `(() => {
    const play = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "");
    if (play) play.click();
    const speed = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "10x");
    if (speed) speed.click();
    return (play ? "play" : "no-play") + "/" + (speed ? "10x" : "no-speed");
  })()`,
  returnByValue: true,
}).then((result) => console.log("PLAY", JSON.stringify(result.result?.value)));
await sleep(waitMs);
const raw = process.argv[5] === "raw";
if (!raw) {
  await send("Runtime.evaluate", {
    expression: `(() => {
      const pause = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "");
      if (pause) pause.click();
      return pause ? "paused" : "no-pause";
    })()`,
    returnByValue: true,
  }).then((result) => console.log("PAUSE", JSON.stringify(result.result?.value)));
  await sleep(400);
  if (process.argv[10] === "ideal") {
    const ideal = await send("Runtime.evaluate", {
      expression: `(() => {
        const state = document.querySelector(".studio")?.__vueParentComponent?.setupState;
        const plotStates = state && state.plotStates;
        if (!plotStates) return "no-plot-states";
        let count = 0;
        for (const plot of Object.values(plotStates)) {
          if (!plot.params) continue;
          plot.params.waterLevelCm = 3;
          plot.params.temperatureC = 25;
          plot.params.humidityPct = 75;
          plot.params.co2Ppm = 600;
          plot.params.lightLux = 20000;
          plot.physiologicalProgress = 88;
          count += 1;
        }
        return "ideal:" + count;
      })()`,
      returnByValue: true,
    });
    console.log("IDEAL", JSON.stringify(ideal.result?.value));
    await sleep(1500);
  }
  if (process.argv[10] === "sunny") {
    const sunny = await send("Runtime.evaluate", {
      expression: `(() => {
        const buttons = [...document.querySelectorAll("button")];
        const open = buttons.find((el) => el.textContent.includes("天气设置"));
        if (open) open.click();
        return open ? "opened" : "no-weather-button";
      })()`,
      returnByValue: true,
    });
    console.log("WEATHER_OPEN", JSON.stringify(sunny.result?.value));
    await sleep(600);
    await send("Runtime.evaluate", {
      expression: `(() => {
        const buttons = [...document.querySelectorAll("button")];
        const sim = buttons.find((el) => el.textContent.trim() === "模拟天气");
        if (sim) sim.click();
        return sim ? "simulation" : "no-simulation";
      })()`,
      returnByValue: true,
    });
    await sleep(400);
    const preset = await send("Runtime.evaluate", {
      expression: `(() => {
        const buttons = [...document.querySelectorAll(".weather-btn")];
        const sunny = buttons.find((el) => el.textContent.includes("晴"));
        if (sunny) sunny.click();
        return sunny ? sunny.textContent.trim() : "no-sunny";
      })()`,
      returnByValue: true,
    });
    console.log("WEATHER_PRESET", JSON.stringify(preset.result?.value));
    await sleep(2200);
    await send("Runtime.evaluate", {
      expression: `(() => {
        const close = document.querySelector(".weather-drawer .drawer-close");
        if (close) close.click();
        return close ? "closed" : "no-close";
      })()`,
      returnByValue: true,
    });
    await sleep(600);
  }
  if (process.argv[10] === "healthy") {
    const cleared = await send("Runtime.evaluate", {
      expression: `(() => {
        const state = document.querySelector(".studio")?.__vueParentComponent?.setupState;
        const plotStates = state && state.plotStates;
        if (!plotStates) return "no-plot-states";
        let count = 0;
        for (const plot of Object.values(plotStates)) {
          plot.stressed = false;
          plot.stressReason = null;
          plot.stressDetail = null;
          count += 1;
        }
        return "cleared:" + count;
      })()`,
      returnByValue: true,
    });
    console.log("HEALTHY", JSON.stringify(cleared.result?.value));
    await sleep(700);
  }
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const dismissed = await send("Runtime.evaluate", {
      expression: `(() => {
        const dismiss = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "稍后处理");
        if (dismiss) dismiss.click();
        return dismiss ? "dismissed" : "no-report";
      })()`,
      returnByValue: true,
    });
    console.log("DISMISS", JSON.stringify(dismissed.result?.value));
    if (dismissed.result?.value === "dismissed") break;
    await sleep(900);
  }
  await sleep(1000);
  const selectId = process.argv[9] || "";
  if (selectId) {
    const debug = await send("Runtime.evaluate", {
      expression: `(() => {
        const el = document.querySelector(".twin-scene");
        const component = el && el.__vueParentComponent;
        const state = component && component.setupState;
        const farm = state && state.farm;
        return {
          exposed: component && component.exposed ? Object.keys(component.exposed) : [],
          setup: state ? Object.keys(state).filter((key) => /farm|selected|registry|scene/i.test(key)) : [],
          registry: farm && farm.registry ? [...farm.registry.keys()].slice(0, 8) : null,
          groups: farm && farm.riceBatches && farm.riceBatches.groups
            ? [...farm.riceBatches.groups.entries()]
                .filter(([, group]) => group.mesh.count > 0)
                .map(([key, group]) => [key, group.mesh.count])
            : null,
          selected: state ? state.selectedId : null,
        };
      })()`,
      returnByValue: true,
    });
    console.log("DEBUG", JSON.stringify(debug.result?.value));
    const selected = await send("Runtime.evaluate", {
      expression: `(() => {
        const el = document.querySelector(".twin-scene");
        const component = el && el.__vueParentComponent;
        const exposed = component && component.exposed;
        if (exposed && typeof exposed.selectObject === "function") {
          exposed.selectObject(${JSON.stringify(selectId)});
          return "selected:" + ${JSON.stringify(selectId)};
        }
        return "no-select-api";
      })()`,
      returnByValue: true,
    });
    console.log("SELECT", JSON.stringify(selected.result?.value));
    await sleep(3500);
    const active = await send("Runtime.evaluate", {
      expression: `(() => {
        const farm = document.querySelector(".twin-scene")?.__vueParentComponent?.setupState?.farm;
        return farm && farm.riceBatches && farm.riceBatches.groups
          ? [...farm.riceBatches.groups.entries()]
              .filter(([, group]) => group.mesh.count > 0)
              .map(([key, group]) => [key, group.mesh.count])
          : null;
      })()`,
      returnByValue: true,
    });
    console.log("ACTIVE_GROUPS", JSON.stringify(active.result?.value));
  } else {
    const clickX = Number(process.argv[6] || 700);
    const clickY = Number(process.argv[7] || 300);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: clickX, y: clickY, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: clickX, y: clickY, button: "left", clickCount: 1 });
    await sleep(4000);
  }
}
const shot = await send("Page.captureScreenshot", { format: "png" });
fs.writeFileSync(outFile, Buffer.from(shot.data, "base64"));
console.log("SHOT", outFile);
console.log("CONSOLE\n" + consoleLines.slice(-60).join("\n"));
ws.close();
chrome.kill();
