// Holds a Duffel test flight for a sample persona and prints Duffel's full
// answer, which the flight contract does not pass on. Test mode only.
//
//   DUFFEL_API_KEY=duffel_test_... node duffel-hold-check.mjs [persona] [FROM] [TO] [YYYY-MM-DD]
import { readFileSync } from "node:fs";

const key = process.env.DUFFEL_API_KEY ?? "";
if (!key.startsWith("duffel_test_")) throw new Error("Set DUFFEL_API_KEY to a Duffel test token (duffel_test_…).");
const [id = "alex", from = "LHR", to = "JFK", date = "2027-02-09"] = process.argv.slice(2);

const personas = JSON.parse(readFileSync(new URL("../public/personas.json", import.meta.url), "utf8"));
const p = personas.find((x) => x.id === id);
if (!p) throw new Error(`No persona "${id}"; pick one of ${personas.map((x) => x.id).join(", ")}.`);
const title = (w) => w.toLowerCase().replace(/(^|[ '-])\p{L}/gu, (c) => c.toUpperCase());
const ALPHA2 = { GBR: "GB", USA: "US", SGP: "SG", FRA: "FR" };

async function duffel(path, body) {
  const res = await fetch(`https://api.duffel.com${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Duffel-Version": "v2", Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ data: body }),
  });
  return { status: res.status, json: await res.json() };
}

function report(step, r) {
  console.log(`${step}: HTTP ${r.status}`);
  for (const e of r.json.errors ?? []) console.log(`  ${e.code}: ${e.title} — ${e.message}${e.source?.pointer ? ` (at ${e.source.pointer})` : ""}`);
}

const search = await duffel("/air/offer_requests?return_offers=true", {
  slices: [{ origin: from, destination: to, departure_date: date }],
  passengers: [{ type: "adult" }],
  cabin_class: "economy",
});
report(`Search ${from}→${to} on ${date}`, search);
const offers = search.json.data?.offers ?? [];
const offer = offers.find((o) => o.owner?.iata_code === "ZZ" && !o.payment_requirements?.requires_instant_payment)
  ?? offers.find((o) => !o.payment_requirements?.requires_instant_payment);
if (!offer) throw new Error("No holdable offer on that route and date; try another date.");
console.log(`Offer: ${offer.owner.name}, ${offer.total_amount} ${offer.total_currency}`);

const passenger = {
  id: offer.passengers[0].id,
  title: p.title,
  phone_number: p.phone,
  given_name: title(p.passport.given_names),
  family_name: title(p.passport.surname),
  born_on: p.passport.date_of_birth,
  gender: p.passport.sex.toLowerCase(),
  email: `${id}.sample@example.com`,
  identity_documents: [{ type: "passport", unique_identifier: p.passport.number, issuing_country_code: ALPHA2[p.passport.issuing_country], expires_on: p.passport.date_of_expiry }],
};
const hold = await duffel("/air/orders", { type: "hold", selected_offers: [offer.id], passengers: [passenger] });
report(`Hold for ${passenger.given_name} ${passenger.family_name}`, hold);
if (hold.json.data) console.log(`Held: order ${hold.json.data.id}, booking reference ${hold.json.data.booking_reference}. It lapses unpaid; nothing is charged.`);
