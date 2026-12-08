
import {DURATION_TYPES, slugify, validItemSlug, validSlug, findScreen, validTime, validEnd, validDuration, validYear, validMonthDay, normalizeMonthDay, validEmail, MESSAGE_MAX, defaultDuration, findConflict, rotationSlots, validRotationMinutes, todayISO, DAYS} from "./lib.js";

const nul = (v) => (v === "" || v === undefined ? null : v);
const num = (v) => (v === "" || v === undefined || v === null ? null : Number(v));
const toRow = {
  item: (i) => ({title: i.title, slug: i.slug, authorship: nul(i.authorship), url: i.url,
    year_created: num(i.yearCreated), month_day_created: nul(i.monthDayCreated),
    date_related_notes: nul(i.dateRelatedNotes),
    abstract: nul(i.abstract),
    where_created: nul(i.whereCreated),
    publisher: nul(i.publisher), media: nul(i.media), delivery: nul(i.delivery), duration: nul(i.duration), duration_type: i.durationType, notes: nul(i.notes),
    course: nul(i.course), mentor: nul(i.mentor), license: nul(i.license), credits: nul(i.credits),
    hide_url: !!i.hideURL, further_info_url: nul(i.furtherInfoURL)}),
  member: (m) => ({item_id: m.itemId, screen_id: m.screenId, rotation: !!m.rotation}),
  screen: (s) => ({number: s.number, slug: s.slug, name: nul(s.name), show_titles_link: s.showTitlesLink, transition_message: nul(s.transitionMessage)}),
  slot: (s) => ({screen_id: s.screenId, item_id: s.itemId, days: s.days, start_time: s.start, end_time: s.end, weeks: s.weeks, from_date: s.from, rotation: !!s.rotation})
};
const fromRow = {
  item: (r) => ({id: r.id, title: r.title, slug: r.slug ?? "", authorship: r.authorship ?? "", url: r.url,
    yearCreated: r.year_created == null ? "" : String(r.year_created), monthDayCreated: r.month_day_created ?? "",
    dateRelatedNotes: r.date_related_notes ?? "",
    abstract: r.abstract ?? "",
    whereCreated: r.where_created ?? "",
    publisher: r.publisher ?? "", media: r.media ?? "", delivery: r.delivery ?? "", duration: r.duration ?? "", durationType: r.duration_type ?? "work", notes: r.notes ?? "",
    course: r.course ?? "", mentor: r.mentor ?? "", license: r.license ?? "", credits: r.credits ?? "",
    hideURL: !!r.hide_url, furtherInfoURL: r.further_info_url ?? ""}),
  // A membership: the item belongs to the screen; rotation = it is also in that screen's rotation
  member: (r) => ({id: r.id, itemId: r.item_id, screenId: r.screen_id, rotation: !!r.rotation}),
  // pinnedItemId is read-only here: toRow.screen leaves it alone, so saving a screen never changes what is pinned
  screen: (r) => ({id: r.id, number: r.number, slug: r.slug, name: r.name ?? "", showTitlesLink: r.show_titles_link !== false, transitionMessage: r.transition_message ?? "", pinnedItemId: r.pinned_item_id ?? null}),
  slot: (r) => ({id: r.id, screenId: r.screen_id, itemId: r.item_id, days: r.days, start: r.start_time, end: r.end_time, weeks: r.weeks, from: r.from_date, rotation: !!r.rotation}),
  // A contact form message (read-only: only the send_message database function writes them)
  message: (r) => ({id: r.id, name: r.name ?? "", email: r.email, message: r.message, createdAt: r.created_at})
};

const filterOf = (where) => Object.entries(where).map(([k, v]) => k + "=eq." + v).join("&") || "id=not.is.null";

export function supabaseAdapter({url, anonKey}) {
  let token = null;
  const headers = (extra) => ({apikey: anonKey, Authorization: "Bearer " + (token ?? anonKey), "Content-Type": "application/json", ...extra});
  const call = async (path, opts = {}) => {
    const r = await fetch(url + "/rest/v1/" + path, {cache: "no-store", ...opts, headers: headers(opts.headers)});
    if (r.status === 401) {
      // The sign-in has expired (or was never made). Forget the dead token so the Admin page offers its sign-in form again;
      // the page keeps the record being edited, so signing in and repeating the action loses nothing.
      token = null;
      throw new Error("Your sign-in has expired. Sign in again at the top of the page, then repeat what you were doing; anything you had typed is kept.");
    }
    if (!r.ok) throw new Error(r.status + " " + (await r.text()));
    // a successful POST/PATCH without Prefer: return=representation answers 201/200 with an empty body
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  };
  const tbl = (t) => t === "member" ? "jukebox_item_screens" : "jukebox_" + t + "s";
  return {
    name: "supabase",
    needsSignIn: true,
    get canWrite() { return !!token; },
    async signIn(email, password) {
      const r = await fetch(url + "/auth/v1/token?grant_type=password", {method: "POST",
        headers: {apikey: anonKey, "Content-Type": "application/json"}, body: JSON.stringify({email, password})});
      if (!r.ok) throw new Error("Sign-in failed");
      token = (await r.json()).access_token;
    },
    // where/not are {column: value}: only rows that match every "where" pair and none of the "not" pairs
    list: (t, {where = {}, not = {}} = {}) => call(tbl(t) + "?select=*&order=" + (t === "item" ? "title" : t === "screen" ? "number" : t === "slot" ? "start_time" : t === "message" ? "created_at.desc" : "item_id")
      + Object.entries(where).map(([k, v]) => "&" + k + "=eq." + v).join("") + Object.entries(not).map(([k, v]) => "&" + k + "=neq." + v).join("")),
    async insert(t, row) { return (await call(tbl(t), {method: "POST", headers: {Prefer: "return=representation"}, body: JSON.stringify(row)}))[0]; },
    async update(t, id, row) {
      const body = t === "item" ? {...row, updated_at: new Date().toISOString()} : row;
      return (await call(tbl(t) + "?id=eq." + id, {method: "PATCH", headers: {Prefer: "return=representation"}, body: JSON.stringify(body)}))[0];
    },
    async remove(t, id) { await call(tbl(t) + "?id=eq." + id, {method: "DELETE"}); },
    // Bulk operations. "where" is {column: value}; PostgREST refuses an unfiltered delete/patch, so "every row" is id-not-null.
    async insertMany(t, rows) { await call(tbl(t), {method: "POST", body: JSON.stringify(rows)}); },
    async removeAll(t, where = {}) { await call(tbl(t) + "?" + filterOf(where), {method: "DELETE"}); },
    async updateAll(t, row, where = {}) { await call(tbl(t) + "?" + filterOf(where), {method: "PATCH", body: JSON.stringify(row)}); },
    // A database function (see schema.sql) that anyone may call, signed in or not
    async rpc(name, args) { await call("rpc/" + name, {method: "POST", body: JSON.stringify(args)}); }
  };
}

export function localAdapter(key = "dxd-jukebox-dev") {
  const write = (d) => localStorage.setItem(key, JSON.stringify(d));
  const read = () => {
    let d; try { d = JSON.parse(localStorage.getItem(key)); } catch { d = null; }
    d = {item: [], slot: [], screen: [], member: [], message: [], ...d};
    if (!d.screen.length) {   // first run, or data saved before screens existed: one default screen takes every existing slot
      const s = {id: crypto.randomUUID(), number: 1, slug: "main", name: "Main", show_titles_link: true, pinned_item_id: null};
      d.screen.push(s);
      d.slot = d.slot.map((x) => ({screen_id: s.id, ...x}));
      write(d);
    }
    return d;
  };
  return {
    name: "local", needsSignIn: false, canWrite: true, async signIn() {},
    async list(t, {where = {}, not = {}} = {}) {
      return read()[t].filter((x) => Object.entries(where).every(([k, v]) => x[k] === v) && Object.entries(not).every(([k, v]) => x[k] !== v));
    },
    async insert(t, row) { const d = read(), r = {id: crypto.randomUUID(), ...row}; d[t].push(r); write(d); return r; },
    async update(t, id, row) { const d = read(), i = d[t].findIndex((x) => x.id === id); d[t][i] = {...d[t][i], ...row}; write(d); return d[t][i]; },
    async insertMany(t, rows) { const d = read(); d[t].push(...rows.map((r) => ({id: crypto.randomUUID(), ...r}))); write(d); },
    async removeAll(t, where = {}) { const d = read(); d[t] = d[t].filter((x) => !Object.entries(where).every(([k, v]) => x[k] === v)); write(d); },
    async updateAll(t, row, where = {}) { const d = read(); d[t] = d[t].map((x) => Object.entries(where).every(([k, v]) => x[k] === v) ? {...x, ...row} : x); write(d); },
    // The two database functions (schema.sql): send_message stores a contact form message, and studio_pin pins an item of
    // screen 2's rotation
    async rpc(name, args) {
      if (name === "send_message") {
        const d = read();
        d.message.push({id: crypto.randomUUID(), created_at: new Date().toISOString(), name: args.p_name || null, email: args.p_email, message: args.p_message});
        write(d);
        return;
      }
      const {p_item} = args, d = read(), s = d.screen.find((x) => x.number === 2);
      if (!s) throw new Error("There is no screen 2");
      if (p_item && !d.slot.some((x) => x.screen_id === s.id && x.rotation && x.item_id === p_item)) throw new Error("That item is not in the studio rotation");
      s.pinned_item_id = p_item ?? null; write(d);
    },
    async remove(t, id) {
      const d = read(); d[t] = d[t].filter((x) => x.id !== id);
      if (t === "item") { d.slot = d.slot.filter((s) => s.item_id !== id); d.member = d.member.filter((m) => m.item_id !== id); d.screen = d.screen.map((s) => s.pinned_item_id === id ? {...s, pinned_item_id: null} : s); }
      if (t === "screen") { d.slot = d.slot.filter((s) => s.screen_id !== id); d.member = d.member.filter((m) => m.screen_id !== id); }
      write(d);
    }
  };
}

const describe = (s) => s.days.map((d) => DAYS[d]).join("/") + " " + s.start + "-" + s.end;
const str = (v) => String(v ?? "").trim();

// Trim, normalize Month/Day, and validate.
// Required: title, url, year created. Duration is optional: when blank it is stored empty and load() supplies the default.
function cleanItem(item) {
  const it = {...item};
  // An item that came back from load() carries the slot-derived duration in "duration". If that value is still
  // unchanged it must not be frozen into the record; a duration the user typed (different from it) is kept.
  if (it.durationIsDefault && it.duration === it.durationDefault) it.duration = "";
  for (const k of ["title", "slug", "url", "yearCreated", "monthDayCreated", "duration", "durationType", "furtherInfoURL", "abstract"]) it[k] = str(it[k]);
  it.hideURL = !!it.hideURL;
  if (!it.title) throw new Error("Title is required");
  it.slug = it.slug.toLowerCase() || slugify(it.title);   // blank = the title in lowercase letters and digits
  if (!it.slug) throw new Error("Slug is required: the title has no letters or digits to make one from, so type a slug");
  if (!validItemSlug(it.slug)) throw new Error("Slug must be lowercase letters and digits only, e.g. mywork2024");
  if (!it.url) throw new Error("URL is required");
  if (!validYear(it.yearCreated)) throw new Error("Year created is required: a four-digit year, e.g. 2024");
  if (it.monthDayCreated && !validMonthDay(it.monthDayCreated)) throw new Error("Month/Day created must be a real date as M/D, e.g. 3/14, or a month number 1-12");
  if (it.monthDayCreated) it.monthDayCreated = normalizeMonthDay(it.monthDayCreated);
  if (!it.durationType) it.durationType = "work";
  if (!DURATION_TYPES.includes(it.durationType)) throw new Error("Duration type must be one of: " + DURATION_TYPES.join(", "));
  if (it.duration && !validDuration(it.duration)) throw new Error("Duration must be M:SS or H:MM:SS with no leading zero, e.g. 3:45 or 1:02:30 (or leave blank)");
  return it;
}

const noScreen = (ref) => Object.assign(new Error(ref ? 'There is no screen "' + ref + '"' : "No screens are set up"), {code: "no-screen"});

// Slots on other screens matter only for an item's default duration (see load), which changes rarely, so they are
// fetched at most this often per screen instead of on every poll.
const OTHER_SLOTS_MS = 5 * 60 * 1000;

export function createRepo(adapter) {
  let others = null;   // {screenId, at, slots}: slots on every screen but screenId, as of time "at"
  const forgetOthers = () => { others = null; };
  const screensOf = async () => (await adapter.list("screen")).map(fromRow.screen);
  return {
    adapter,
    // screenRef names the screen: its number, its slug, or nothing for the lowest-numbered screen. Returns
    // {items, slots, screens, screen, pinnedItemId, members}: every item, but only that screen's slots and pinned item.
    // Items come back with an effective duration: the entered one, else the length of the item's first slot on this
    // screen (or, failing that, on any screen). When the slot supplied it, durationIsDefault is true and
    // durationDefault holds the same value (nothing is stored on the item).
    // members is every item-screen membership ({itemId, screenId, rotation}), fetched only with {withMembers: true} (the Admin
    // page), else []. It is kept out of the items so a change to it never makes Screen or Titles redraw.
    async load(screenRef, {withMembers = false} = {}) {
      const [i, sc, mem] = await Promise.all([adapter.list("item"), adapter.list("screen"), withMembers ? adapter.list("member") : []]);
      const screens = sc.map(fromRow.screen).sort((a, b) => a.number - b.number);
      const screen = findScreen(screens, screenRef);
      if (!screen) throw noScreen(screenRef);
      const stale = !others || others.screenId !== screen.id || Date.now() - others.at > OTHER_SLOTS_MS;
      const [mine, rest] = await Promise.all([
        adapter.list("slot", {where: {screen_id: screen.id}}),
        stale ? adapter.list("slot", {not: {screen_id: screen.id}}) : null]);
      if (stale) others = {screenId: screen.id, at: Date.now(), slots: rest.map(fromRow.slot)};
      const slots = mine.map(fromRow.slot);
      const all = slots.concat(others.slots);
      const items = i.map(fromRow.item).map((it) => {
        if (it.duration) return it;
        const d = defaultDuration(slots, it.id) || defaultDuration(all, it.id);
        return d ? {...it, duration: d, durationIsDefault: true, durationDefault: d} : it;
      });
      return {items, slots, screens, screen, pinnedItemId: screen.pinnedItemId, members: mem.map(fromRow.member)};
    },
    // item.memberships, if present, is [{screenId, rotation}]: the screens the item belongs to, and whether it is in each
    // one's rotation. The item's stored memberships are made to match it (added, changed or removed); absent = left alone.
    async saveItem(item) {
      const it = cleanItem(item);
      if ((await adapter.list("item")).some((o) => o.id !== it.id && o.slug === it.slug)) throw new Error('Slug "' + it.slug + '" is already used by another item');
      const row = toRow.item(it);
      const saved = fromRow.item(it.id ? await adapter.update("item", it.id, row) : await adapter.insert("item", row));
      if (item.memberships) {
        const want = item.memberships, have = (await adapter.list("member", {where: {item_id: saved.id}})).map(fromRow.member);
        for (const h of have) if (!want.some((w) => w.screenId === h.screenId)) await adapter.remove("member", h.id);
        for (const w of want) {
          const h = have.find((x) => x.screenId === w.screenId);
          if (h && h.rotation !== !!w.rotation) await adapter.update("member", h.id, {rotation: !!w.rotation});
        }
        const added = want.filter((w) => !have.some((h) => h.screenId === w.screenId));
        if (added.length) await adapter.insertMany("member", added.map((w) => toRow.member({...w, itemId: saved.id})));
      }
      return saved;
    },
    deleteItem: (id) => { forgetOthers(); return adapter.remove("item", id); },
    // Screens: a number and a slug, each unique. Deleting a screen deletes its slots; the last screen cannot be deleted.
    async saveScreen(screen) {
      const s = {id: screen.id, number: Number(screen.number), slug: str(screen.slug).toLowerCase(), name: str(screen.name), showTitlesLink: screen.showTitlesLink !== false, transitionMessage: str(screen.transitionMessage)};
      if (!Number.isInteger(s.number) || s.number < 1) throw new Error("Screen number must be a whole number, 1 or more");
      if (s.slug === "all") throw new Error('Screen slug "all" is reserved');
      if (!validSlug(s.slug)) throw new Error("Screen slug must be lowercase letters, digits and hyphens, starting with a letter, e.g. lobby");
      const others = (await screensOf()).filter((o) => o.id !== s.id);
      if (others.some((o) => o.number === s.number)) throw new Error("Screen number " + s.number + " is already used");
      if (others.some((o) => o.slug === s.slug)) throw new Error('Screen slug "' + s.slug + '" is already used');
      const row = toRow.screen(s);
      return fromRow.screen(s.id ? await adapter.update("screen", s.id, row) : await adapter.insert("screen", row));
    },
    async deleteScreen(id) {
      if ((await screensOf()).length < 2) throw new Error("The last screen cannot be deleted");
      forgetOthers();
      await adapter.remove("screen", id);
    },
    async addSlot({screenId, itemId, days, start, end, weeks = 0, from}) {
      if (!screenId) throw new Error("Choose a screen");
      if (!validTime(start)) throw new Error("Start must be HH:MM in 5-minute steps");
      if (!validEnd(end)) throw new Error("End must be HH:MM in 5-minute steps (24:00 allowed)");
      if (!(start < end)) throw new Error("End must be later than start");
      if (!days?.length) throw new Error("Choose at least one day");
      const slot = {screenId, itemId, days, start, end, weeks, from};
      // only this screen's slots count: screens are independent. Generated rotation slots are ignored: a manual slot
      // overrides them, so it may sit on top of a rotation
      const existing = (await adapter.list("slot", {where: {screen_id: screenId}})).map(fromRow.slot).filter((s) => !s.rotation);
      const clash = findConflict(existing, slot);
      if (clash) throw new Error("Overlaps an existing slot (" + describe(clash) + ")");
      forgetOthers();
      return fromRow.slot(await adapter.insert("slot", toRow.slot(slot)));
    },
    deleteSlot: (id) => { forgetOthers(); return adapter.remove("slot", id); },
    // Rotation, for one screen: replaces that screen's previous rotation with back-to-back slots cycling through the items
    // whose membership of the screen has its rotation flag on (items by title). Manual slots are kept and win
    // over rotation slots where they overlap (see currentInfo). The old rotation slots are removed first, so a failed
    // insert leaves no rotation.
    async generateRotation(minutes, screenId) {
      if (!validRotationMinutes(minutes)) throw new Error("Slot duration must be a whole number of minutes, a multiple of 5 (5-1440)");
      const [items, members, screens] = await Promise.all([adapter.list("item"), adapter.list("member", {where: {screen_id: screenId}}), screensOf()]);
      const screen = screens.find((s) => s.id === screenId);
      if (!screen) throw noScreen();
      const ids = items.filter((r) => members.some((m) => m.item_id === r.id && m.rotation)).map((r) => r.id);
      if (!ids.length) throw new Error("No items are in the rotation for screen " + screen.number);
      forgetOthers();
      await adapter.removeAll("slot", {rotation: true, screen_id: screenId});
      await adapter.insertMany("slot", rotationSlots(ids, minutes, todayISO()).map((s) => toRow.slot({...s, screenId})));
    },
    clearRotation: (screenId) => { forgetOthers(); return adapter.removeAll("slot", {rotation: true, screen_id: screenId}); },
    // Takes every item out of one screen's rotation (memberships stay). Slots (including generated rotations) are not touched.
    resetRotationFlags: (screenId) => adapter.updateAll("member", {rotation: false}, {screen_id: screenId}),
    // Pinning, per screen: a screen has at most one pinned item. It is what that screen's Screen and Titles show, over any
    // slot, until unpinned. Slots and the rotation are not touched.
    pinItem: (screenId, itemId) => adapter.update("screen", screenId, {pinned_item_id: itemId}),
    unpinItem: (screenId) => adapter.update("screen", screenId, {pinned_item_id: null}),
    // Public (no sign-in) control of screen 2 ("studio"): pins an item of its generated rotation, or null to clear the pin
    studioPin: (itemId) => adapter.rpc("studio_pin", {p_item: itemId ?? null}),
    // Contact form (About page), open to anyone with no sign-in: a database function that only adds a row to jukebox_messages,
    // which only the signed-in admin can read. The name is optional. A problem with what was typed is an Error with
    // code "invalid" whose message is fit to show; anything else (network, database) is a plain error.
    async sendMessage({name, email, message}) {
      const n = str(name), e = str(email), m = str(message);
      const invalid = (text) => Object.assign(new Error(text), {code: "invalid"});
      if (!validEmail(e)) throw invalid("Please enter an email address to reply to.");
      if (!m) throw invalid("Please write a message.");
      if (n.length > MESSAGE_MAX.name || m.length > MESSAGE_MAX.message) throw invalid("That is too long: names are limited to " + MESSAGE_MAX.name + " characters and messages to " + MESSAGE_MAX.message + ".");
      await adapter.rpc("send_message", {p_name: n, p_email: e, p_message: m});
    },
    // The Admin page's Messages panel: what visitors sent through that form, newest first. Reading and deleting need the
    // admin sign-in (the database refuses anyone else).
    async listMessages() {
      return (await adapter.list("message")).map(fromRow.message).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    },
    deleteMessage: (id) => adapter.remove("message", id)
  };
}
