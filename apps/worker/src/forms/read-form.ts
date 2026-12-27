import type { Frame } from "playwright-core";

/** How a question is answered on the page, which decides how it is filled in. */
export type Widget = "text" | "long" | "date" | "select" | "list" | "radio" | "buttons" | "boxes" | "tick" | "file";

export interface Field {
  /** Written onto the element, so it can be found again. */
  key: string;
  label: string;
  widget: Widget;
  required: boolean;
  options: string[];
  value: string;
  /** Names the page uses itself, for when the label says little. */
  hint: string;
}

export interface FormSnapshot {
  fields: Field[];
  /** A picture to copy or a box to tick that proves a person is there. */
  hasVisibleCheck: boolean;
}

/**
 * Runs inside the page. Everything it needs has to be in this one function. Reads what a person would see: anything
 * hidden is left out, which also keeps clear of the invisible fields sites use to catch programs.
 */
function read(): FormSnapshot | null {
  const text = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
  const isShown = (e: Element) => {
    const box = e.getBoundingClientRect();
    const style = getComputedStyle(e);
    return box.width > 1 && box.height > 1 && style.visibility !== "hidden" && style.display !== "none";
  };
  type Input = HTMLInputElement;
  const SUBMIT = /^(submit|submit (my |your )?application|apply|apply now|send|send application|submit & apply)$/i;

  const submits = [...document.querySelectorAll<HTMLElement>("button, input[type=submit], [role=button], a")].filter(
    (b) => isShown(b) && SUBMIT.test(text(b.innerText || (b as Input).value)),
  );
  const file = [...document.querySelectorAll<Input>("input[type=file]")].at(-1);
  const email = [...document.querySelectorAll<Input>("input")].find(
    (i) => isShown(i) && (i.type === "email" || /e-?mail/i.test(`${i.name} ${i.id} ${text(i.labels?.[0]?.textContent)}`)),
  );
  // A newsletter box also asks for an email, so there has to be a resume or a name next to it.
  const isNameNear = (root: Element) => [...root.querySelectorAll<Input>("input")].some((i) => isShown(i) && /name/i.test(`${i.name} ${i.id} ${text(i.labels?.[0]?.textContent)}`));
  const root = email?.closest("form") ?? file?.closest("form") ?? document.body;
  if (!email || !(file || isNameNear(root))) return null;
  const submit = submits.find((b) => root.contains(b)) ?? root.querySelector<HTMLElement>("button[type=submit], input[type=submit]") ?? submits.at(-1);
  if (!submit) return null;
  document.querySelectorAll("[data-applier-submit]").forEach((e) => e.removeAttribute("data-applier-submit"));
  submit.setAttribute("data-applier-submit", "");

  const CONTROL = "input, select, textarea, [role=radio]";
  /** Text of an element without what is inside its controls, such as every option of a list. */
  const ownText = (e: Element) => {
    const copy = e.cloneNode(true) as Element;
    copy.querySelectorAll("select, textarea, button, script, style, svg").forEach((x) => x.remove());
    return text(copy.textContent);
  };
  const byIds = (ids: string | null) => text((ids ?? "").split(/\s+/).map((id) => (id && document.getElementById(id)?.textContent) || "").join(" "));
  const starred = (e: Element) => [e, ...e.querySelectorAll("*")].some((x) => /[*✱]/.test(getComputedStyle(x, "::after").content + getComputedStyle(x, "::before").content));
  let isStarred = false;

  /** The words just before a control, from the closest box that holds nothing else to answer. */
  const wordsBefore = (members: Element[]) => {
    const first = members[0]!;
    for (let box = first.parentElement, up = 0; box && up < 9 && root.contains(box); box = box.parentElement, up++) {
      if (!members.every((m) => box!.contains(m))) continue;
      const others = [...box.querySelectorAll(CONTROL)].some((c) => !members.includes(c) && !members.some((m) => m.contains(c)) && isShown(c));
      if (others) return "";
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      let words = "";
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!(first.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING)) break;
        const parent = node.parentElement!;
        const isOption = members.length > 1 && members.some((m) => (m as Input).labels?.[0]?.contains(parent) || m.contains(parent));
        if (!isOption && !parent.closest("script, style, option, button, .select2, [role=combobox], [role=listbox]") && isShown(parent)) words += ` ${node.textContent}`;
      }
      if (text(words)) {
        isStarred ||= starred(box) && members.length > 0;
        return text(words);
      }
    }
    return "";
  };

  const labelOf = (e: Element) => {
    const own = (e as Input).labels?.[0];
    if (own) isStarred ||= starred(own);
    return (own && ownText(own)) || byIds(e.getAttribute("aria-labelledby")) || text(e.getAttribute("aria-label")) || wordsBefore([e]) || text((e as Input).placeholder) || text((e as Input).name);
  };
  /** A box whose words sit next to it without being tied to it. */
  const wordsAround = (e: Element) => {
    for (let box = e.parentElement, up = 0; box && up < 3; box = box.parentElement, up++) {
      if ([...box.querySelectorAll(CONTROL)].some((c) => c !== e && isShown(c))) return "";
      if (ownText(box)) return ownText(box);
    }
    return "";
  };
  const groupLabel = (members: Element[]) => {
    const group = members[0]!.closest("fieldset, [role=radiogroup], [role=group]");
    const legend = group && members.every((m) => group.contains(m)) ? text(group.querySelector("legend")?.textContent) || byIds(group.getAttribute("aria-labelledby")) || text(group.getAttribute("aria-label")) : "";
    return legend || wordsBefore(members) || text((members[0] as Input).name);
  };
  const optionLabel = (e: Element) => {
    const own = (e as Input).labels?.[0];
    return (own && ownText(own)) || text(e.getAttribute("aria-label")) || text((e as HTMLElement).innerText) || text((e as Input).value);
  };

  const fields: Field[] = [];
  let next = 0;
  const add = (members: Element[], widget: Widget, label: string, options: string[], value: string) => {
    const key = String(next++);
    members.forEach((m, index) => m.setAttribute("data-applier", members.length > 1 || ["radio", "buttons", "boxes"].includes(widget) ? `${key}-${index}` : key));
    const required = isStarred || /[*✱]\s*$|\(required\)/i.test(label) || members.some((m) => (m as Input).required || m.getAttribute("aria-required") === "true");
    isStarred = false;
    const hint = [(members[0] as Input).type === "number" ? "[number]" : (members[0] as Input).readOnly ? "[read-only]" : "", (members[0] as Input).name, (members[0] as Input).id, (members[0] as Input).placeholder].map(text).filter(Boolean).join(" ").slice(0, 160);
    fields.push({ key, label: text(label.replace(/[*✱]/g, " ")).slice(0, 900) || "Unnamed question", widget, required, options: options.slice(0, 400), value, hint });
  };
  const isPressed = (b: Element) => b.getAttribute("aria-pressed") === "true" || b.getAttribute("aria-checked") === "true" || /(^|[\s_-])(active|selected|checked)([\s_-]|$)/i.test(b.className);

  root.querySelectorAll("[data-applier]").forEach((e) => e.removeAttribute("data-applier"));
  const seen = new Set<Element>();
  for (const e of root.querySelectorAll<HTMLElement>("input, select, textarea, [role=radiogroup], button")) {
    if (seen.has(e) || (e as Input).disabled) continue;
    const input = e as Input;

    if (e.tagName === "BUTTON") {
      // Yes and No drawn as two buttons.
      const pair = [...(e.parentElement?.children ?? [])].filter((b): b is HTMLElement => b.tagName === "BUTTON" && isShown(b));
      if (pair.length !== 2 || !/^yes$/i.test(text(pair[0]!.innerText)) || !/^no$/i.test(text(pair[1]!.innerText))) continue;
      pair.forEach((b) => seen.add(b));
      add(pair, "buttons", wordsBefore(pair), pair.map((b) => text(b.innerText)), text(pair.find(isPressed)?.innerText));
      continue;
    }
    if (e.getAttribute("role") === "radiogroup") {
      const members = [...e.querySelectorAll<HTMLElement>("[role=radio]")].filter((m) => m.tagName !== "INPUT" && isShown(m));
      if (members.length > 1) add(members, "buttons", groupLabel(members), members.map(optionLabel), text(members.find(isPressed)?.innerText));
      continue;
    }
    if (input.type === "hidden" || (e.getAttribute("aria-hidden") === "true" && e.tagName !== "SELECT") || /captcha/i.test(`${input.name} ${input.id} ${input.placeholder}`)) continue;
    if (input.type === "file") {
      add([e], "file", `${wordsBefore([e])} ${labelOf(e)}`, [], [...(input.files ?? [])].map((f) => f.name).join(", "));
      continue;
    }
    if (input.type === "radio" || input.type === "checkbox") {
      const isVisible = (i: Input) => isShown(i) || [...(i.labels ?? [])].some(isShown);
      if (!isVisible(input)) continue;
      const box = e.closest("fieldset, [role=radiogroup], [role=group]");
      const alike = [...root.querySelectorAll<Input>(`input[type=${input.type}]`)].filter((i) => isVisible(i) && (input.name && i.name === input.name ? true : Boolean(box && i.closest("fieldset, [role=radiogroup], [role=group]") === box && input.type === i.type)));
      alike.forEach((i) => seen.add(i));
      if (alike.length > 1 || input.type === "radio") {
        const chosen = alike.filter((i) => i.checked).map(optionLabel).join(", ");
        add(alike, input.type === "radio" ? "radio" : "boxes", groupLabel(alike), alike.map(optionLabel), chosen);
      } else add([e], "tick", (input.labels?.[0] && ownText(input.labels[0])) || wordsAround(e) || labelOf(e), [], input.checked ? "Yes" : "");
      continue;
    }
    if (["submit", "button", "image", "reset", "search"].includes(input.type)) continue;
    if (e.tagName === "SELECT") {
      const select = e as unknown as HTMLSelectElement;
      // Often hidden behind a prettier copy, which shows in the same box.
      if (!isShown(e) && !(e.parentElement && isShown(e.parentElement))) continue;
      const options = [...select.options].filter((o) => o.value && !/^(select|choose|please|--)/i.test(text(o.text))).map((o) => text(o.text));
      const chosen = select.selectedOptions[0];
      const isDialCode = options.filter((o) => /^\+\d|\(\+\d|\+\d+$/.test(o)).length > 20;
      const label = labelOf(e);
      add([e], "select", isDialCode && !/code|country/i.test(label) || label === input.name && isDialCode ? "Country code" : label, options, chosen && options.includes(text(chosen.text)) ? text(chosen.text) : "");
      continue;
    }
    if (!isShown(e) || e.closest(".select2, .select2-container")) continue;
    if (e.getAttribute("role") === "combobox" || e.getAttribute("aria-autocomplete") === "list") {
      const shown = text(e.closest<HTMLElement>('[class*="control"]')?.innerText);
      add([e], "list", labelOf(e), [], input.value || (/^(select|start typing|search)/i.test(shown) ? "" : shown));
      continue;
    }
    if (input.tabIndex === -1 && !input.name) continue;
    if (input.readOnly && !input.required && input.value) continue;
    add([e], input.type === "date" ? "date" : e.tagName === "TEXTAREA" ? "long" : "text", labelOf(e), [], input.value);
  }

  const hasPicture = [...document.querySelectorAll("img, canvas, input")].some((e) => isShown(e) && /captcha/i.test(`${e.getAttribute("alt")} ${e.id} ${e.getAttribute("name")} ${e.getAttribute("src")?.slice(0, 300)} ${e.getAttribute("placeholder")}`));
  const hasBox = [...document.querySelectorAll("iframe")].some((f) => {
    const box = f.getBoundingClientRect();
    if (!isShown(f) || !/captcha|turnstile|challenges\.cloudflare/i.test(f.src) || /size=invisible/.test(f.src) || f.closest(".grecaptcha-badge")) return false;
    return box.width > 200 && box.height > 50 && box.top > -1000;
  });
  return { fields, hasVisibleCheck: hasPicture || hasBox };
}

/** A frame that is still loading, as a captcha's can be, would otherwise hold everything up. */
export const soon = <T>(work: Promise<T>, instead: T, ms = 2500): Promise<T> => {
  let timer: NodeJS.Timeout;
  const late = new Promise<T>((resolve) => (timer = setTimeout(() => resolve(instead), ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
};

export const readForm = (frame: Frame) => soon(frame.evaluate(read), null, 8000);
