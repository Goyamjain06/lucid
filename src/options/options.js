const $ = (id) => document.getElementById(id);
const status = (t) => ($("status").textContent = t);

chrome.storage.local.get("apiKey").then(({ apiKey }) => {
  if (apiKey) { $("key").placeholder = "Key saved — paste a new one to replace it"; status("✓ A key is saved."); }
});

$("save").addEventListener("click", async () => {
  const key = $("key").value.trim();
  if (!key) return status("Paste a key first.");
  if (!key.startsWith("sk-ant-")) return status("That doesn't look like an Anthropic key (should start with sk-ant-).");
  await chrome.storage.local.set({ apiKey: key });
  $("key").value = "";
  $("key").placeholder = "Key saved — paste a new one to replace it";
  status("✓ Saved. AI agents are on.");
});

$("clear").addEventListener("click", async () => {
  await chrome.storage.local.remove("apiKey");
  $("key").placeholder = "sk-ant-…";
  status("Key removed. Lucid will use on-device agents only.");
});

// ---- Lucid cloud (AWS Lambda) ----
const cloudStatus = (t) => ($("cloudStatus").textContent = t);
const LAMBDA_URL = /^https:\/\/[a-z0-9]+\.lambda-url\.us-east-1\.on\.aws\/?$/;

chrome.storage.local.get("cloud").then(({ cloud }) => {
  if (cloud?.url) {
    $("cloudUrl").value = cloud.url;
    $("cloudToken").placeholder = "Token saved — paste a new one to replace it";
    cloudStatus(`✓ Cloud saved${cloud.model ? ` (${cloud.model})` : ""}.`);
  }
});

$("cloudSave").addEventListener("click", async () => {
  const url = $("cloudUrl").value.trim();
  const token = $("cloudToken").value.trim();
  if (!LAMBDA_URL.test(url)) return cloudStatus("That doesn't look like a Lambda Function URL in us-east-1.");
  const { cloud } = await chrome.storage.local.get("cloud");
  const keep = cloud?.url === url ? cloud : {};
  if (!token && !keep.token) return cloudStatus("Paste the access token too.");
  await chrome.storage.local.set({ cloud: { ...keep, url, token: token || keep.token } });
  $("cloudToken").value = "";
  $("cloudToken").placeholder = "Token saved — paste a new one to replace it";
  cloudStatus("✓ Saved. AI agents now go through AWS Lambda. Try “Test connection”.");
});

$("cloudTest").addEventListener("click", async () => {
  const { cloud } = await chrome.storage.local.get("cloud");
  if (!cloud?.url || !cloud?.token) return cloudStatus("Save a URL and token first.");
  cloudStatus("Testing…");
  const started = performance.now();
  const res = await chrome.runtime.sendMessage({
    type: "lucid:ai",
    task: "summary",
    payload: {
      title: "Libraries add evening hours",
      text: "The city library will stay open until 9 pm on weekdays starting next month. Officials said the change follows a survey in which most residents asked for later hours. The extra time will be covered by part-time staff, and the budget for books will not change.",
      profiles: [],
    },
  });
  const ms = Math.round(performance.now() - started);
  if (res?.ok) cloudStatus(`✓ Connected in ${ms} ms. TL;DR: ${res.data.tldr}`);
  else cloudStatus(`✗ ${res?.error || "No response from the background worker."} (${ms} ms)`);
});

$("cloudClear").addEventListener("click", async () => {
  await chrome.storage.local.remove("cloud");
  $("cloudUrl").value = "";
  $("cloudToken").placeholder = "32-character token from aws/deploy.sh";
  cloudStatus("Cloud removed. Lucid uses the Anthropic key if set, otherwise on-device agents.");
});
