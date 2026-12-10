# 🏠 Flat Hunt – Geneva / Meyrin

A small personal tracker for flat and room ads. Every listing becomes a pin on a map, showing the
rent, contact status, roommates, and pros and cons.

It's a static site (plain HTML/CSS/JS with no build step), so it runs on GitHub Pages as is.

## Features

- **Map** (OpenStreetMap + Leaflet). Each pin shows the total rent (rent + charges) and is colored by status.
- **Add a listing**: click **+ Add listing**, or right-click the map (long-press on a phone) where the flat is.
  - Type an address and press **Find** (OpenStreetMap search), or click/drag the pin on the map.
  - If you place the pin first, the address is filled in for you.
- **Per listing**: title, address, type, rent, charges, size, rooms, furnished, availability, lease length,
  link to the ad and its source (Homegate, Flatfox, Anibis, …), a 1–5 star rating, and:
  - **Contact**: status, channel (email/WhatsApp/platform…), landlord name and details, date contacted,
    viewing date/time, and a follow-up date
  - **Roommates**: how many, plus notes about them
  - **Pros and cons**, one per line
  - free-form notes
- **Statuses**: To contact → Contacted → Viewing planned → Applied → Accepted / Rejected / Not interested.
- **Follow-up reminders**: a ⏰ chip appears when a follow-up date has passed.
- **Filters and sorting**: text search, status, type, max total rent, and sorting by cheapest, best rated,
  closest, or follow-ups first.
- **Reference point** (⋯ menu): set your workplace or uni, and every card shows the straight-line distance to it.
- **Backup**: export and import everything as JSON from the ⋯ menu.
- Works on phones (List/Map tabs) and has a dark mode.

## ⚠️ Where your data lives

Listings are saved in **your browser's localStorage**, not in the repo. This means:

- Nothing private (landlord phone numbers etc.) is published on GitHub, even though the site itself is public.
- Data does **not** sync between devices or browsers. To move it, use **Export backup** on one device and
  **Import backup** on the other. Import merges listings: the most recently edited version of each one wins.
- Clearing browser data deletes your listings, so export a backup now and then. The app reminds you after 7 days.

Don't commit your backup JSON to a public repo.

## Run locally

Any static server works, for example:

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

## Deploy to GitHub Pages

```bash
git init
git add .
git commit -m "Flat hunt tracker"
git branch -M main
git remote add origin https://github.com/<your-user>/<repo-name>.git
git push -u origin main
```

Then on GitHub, go to **Settings → Pages → Build and deployment**, choose **Deploy from a branch**, and pick
`main` / `/ (root)`. After a minute the site is live at `https://<your-user>.github.io/<repo-name>/`.

## Credits

Map data © OpenStreetMap contributors. Address search by Nominatim. Please keep searches to a
reasonable rate: the app only searches when you press **Find**.
