import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** Application forms built the ways real job boards build them. The path picks what the site does when it is sent. */
export async function practiceSite() {
  const received: Record<string, string>[] = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url!, "http://x");
    if (request.method === "POST") {
      let body = "";
      request.on("data", (chunk) => (body += chunk)).on("end", () => (received.push(JSON.parse(body)), response.end("ok")));
      return;
    }
    response.setHeader("content-type", "text/html");
    const mode = url.pathname.slice(1);
    if (mode.startsWith("job-")) response.end(`<h1>Backend Intern</h1><form><input type="email" name="newsletter" placeholder="Email"><button>Subscribe</button></form><a href="/${mode.slice(4)}" target="_blank">Apply for this job</a>`);
    else if (mode === "login") response.end(`<h1>Sign in</h1><input type="email" name="email"><input type="password">`);
    else response.end(form(mode));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { received, url: (path: string) => `http://127.0.0.1:${(server.address() as AddressInfo).port}/${path}`, close: () => server.close() };
}

const form = (mode: string) => `<!doctype html><meta charset="utf-8"><style>.star::after{content:"*"} .trap{position:absolute;left:-9999px;width:0;height:0;overflow:hidden} .menu{display:none} .open .menu{display:block}</style>
<h1>Backend Intern</h1><p>Thank you for your interest in Ledgerly.</p>
<div id="app"><form onsubmit="return send(event)">
  <div><label for="r">Resume *</label><input type="file" id="r" name="resume" onchange="parsed()"></div>
  <label>Full name <span>✱</span><input name="name" required></label>
  <div><label for="e">Email</label><input id="e" type="email" name="email" required></div>
  <div><p>Mobile phone</p>
    <select name="code"><option value="">Select</option>${Array.from({ length: 30 }, (_, i) => `<option value="${i + 70}">+${i + 70}</option>`).join("")}</select>
    <input name="phone" placeholder="Mobile phone"></div>
  <div><label for="li">LinkedIn Profile</label><input id="li" name="linkedin"></div>
  <div><label for="g" class="star">Gender</label><select id="g" name="gender" ${mode === "ask" ? "required" : ""}><option>Select an option</option><option>Male</option><option>Female</option><option>Don't want to disclose</option></select></div>
  <div class="control" id="combo"><label for="c" class="star">Do you know Java?</label><input id="c" role="combobox" aria-required="true" autocomplete="off" onclick="this.parentElement.classList.add('open')" onkeydown="if(event.key==='Escape')this.parentElement.classList.remove('open')">
    <div class="menu"><div role="option" onclick="pick(this)">Yes, professionally</div><div role="option" onclick="pick(this)">No</div></div></div>
  <div><p class="star">Can you work from Bengaluru?</p><div><button type="button" onclick="press(this)">Yes</button><button type="button" onclick="press(this)">No</button><input type="checkbox" name="blr" style="display:none"></div></div>
  <fieldset><legend>Which have you used? *</legend>${["Kafka", "Redis", "Django"].map((o) => `<label><input type="checkbox" name="used" value="${o}">${o}</label>`).join("")}</fieldset>
  <div><p>Why this team? *</p><textarea name="why"></textarea></div>
  <fieldset><legend>SMS</legend><label><input type="radio" name="sms" value="yes">Yes, I consent</label><label><input type="radio" name="sms" value="no">No</label></fieldset>
  <div class="trap"><label>Leave this empty<input name="trap" tabindex="-1"></label></div>
  <label><input type="checkbox" name="news"> Send me news about future jobs</label>
  <label><input type="checkbox" name="consent"> I agree to the privacy policy</label>
  ${mode === "captcha" ? `<img alt="Captcha" width="120" height="40" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><input name="captcha" placeholder="Captcha">` : ""}
  <p id="problem" class="error"></p>
  <button type="submit">Submit application</button>
</form></div>
<script>
  const f = document.forms[0];
  function parsed() { setTimeout(() => { f.name.value = "PARSED WRONGLY"; f.elements.namedItem("name").value = "PARSED WRONGLY"; }, 300); }
  function pick(o) { document.getElementById("c").value = o.textContent; document.getElementById("combo").classList.remove("open"); }
  function press(b) { for (const x of b.parentElement.querySelectorAll("button")) x.setAttribute("aria-pressed", String(x === b)); }
  function send(event) {
    event.preventDefault();
    const data = Object.fromEntries([...new Set([...new FormData(f).keys()])].filter((k) => k !== "resume").map((k) => [k, new FormData(f).getAll(k).join(",")]));
    data.file = f.elements.namedItem("resume").files[0]?.name ?? "";
    data.java = document.getElementById("c").value;
    data.bengaluru = f.querySelector("[aria-pressed=true]")?.textContent ?? "";
    if ("${mode}" === "refuses") { document.getElementById("problem").textContent = "Phone number is not valid"; return false; }
    if ("${mode}" === "challenge") { const i = document.createElement("iframe"); i.src = "about:blank#hcaptcha"; i.width = 400; i.height = 500; document.body.append(i); return false; }
    fetch("/", { method: "POST", body: JSON.stringify(data) }).then(() => {
      if ("${mode}" !== "silent") document.getElementById("app").innerHTML = "<h2>Thank you for applying! We have received your application.</h2>";
    });
    return false;
  }
</script>`;
