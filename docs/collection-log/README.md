# Scapewatch collection log catalog

Every collection log entry in Scapewatch, with where it comes from, its rate and what you need to get it.

- **Entries:** 2,368. This matches the game's own count (`collectionsTotal`) and the planner's `docs/mechanics.md`.
- **Source:** the live game client, build `bb1d2538`, read on 6 Dec 2026. The data comes from the game's `Constants` module (the same code that draws the Collections tab) and from `/shared/data/{items,mobs,nodes,quests,raids}.json`. The entry list was rebuilt with the game's own section functions (`skillingGatherGroups`, `skillingCreateGroups`, `chaosSpecialDropIds`, `gauntletRareDropIds` and others). The set of section and item keys was checked against that rebuild and matches exactly.
- **Files:** `collection-log-catalog.csv` has one row per entry. `collection-log-catalog.json` holds the same rows plus per-section counts.

## Columns

| column | meaning |
|---|---|
| `section` | The game's collection key (`pets`, `feeble`, `raid_chaos`, `chest_t4`, …). Same keys as `player.collections`. |
| `section_label` | The section title shown in game |
| `group` | Row inside the section (monster name, crafting tier, dungeon rares or milestones, …) |
| `item_id`, `name` | Game item id. Names come from the id, except for monster, quest and pet names. |
| `method` | How you get it: `kill`, `raid`, `craft`, `gather`, `process`, `chest`, `task`, `quest`, `xp`, `alms` |
| `kind` | `guaranteed`, `chance` (fixed 1-in-N), `xp-chance` (scales with XP gained), `milestone` (raid achievement), `server-side` (rate not in the game files) |
| `rate`, `one_in`, `rate_unit` | Rate in words, the number N in "1 in N" when it is fixed, and what one roll is (per kill, per run, per loot roll, …) |
| `requirements`, `skill_reqs` | Requirements in words, and as JSON (`{"slay": 46}`) |
| `notes` | Crafting materials, quantities and caveats |

## Sections

| section | entries | how | rate basis |
|---|---:|---|---|
| Pets | 62 | XP in each skill | pet: XP ÷ 10M per action; 1 in 5 pet drops shiny; all-skills pet XP ÷ 100M (shiny ÷ 500M) |
| Capes | 62 | XP milestones | cape at 50M XP; trimmed at 100M XP, or level 120 (400M XP) for Slay, Delve, Fortify, Luck, Alms |
| Lucky tools | 62 | XP in each skill | XP ÷ 1M per action (lantern ÷ 10M); shiny 1 in 5 lucky rolls (lantern ÷ 50M) |
| Task completion unlocks | 43 | completing tasks | relics: novice 1/100, adept 1/500, expert 1/1,000; telescopes 1/100 per tier (1 in 5 of those shiny) |
| Gathering and processing | 175 | do each activity once | guaranteed, except chaos/god raws at 1/2,500 and 1/5,000 per T10 action |
| Creating | 427 | craft or brew each item once | guaranteed; materials listed. God-tier items need the trimmed cape |
| Chest drops T0–T10 | 56 | opening treasure chests | 1/(100 + 50×tier) per loot roll; extender and reducer at 1/(300 − 20×tier); ceil((tier+1)/2) rolls per chest |
| Chest D1/D2 tools | 62 | any chest loot roll | D1 1/300 → 1/100, D2 1/1,500 → 1/500 (T0 → T10); a hit picks an unowned tool |
| Plunder drops | 11 | successful Plunder actions | Thief's Gauntlets 1/500 (T0), 1/(1,000 × tier) |
| Feeble/Dire/Savage/Fell/Ancient/Chaos mobs | 819 | Slay kills | per monster, per rare drop: 1/50 to 1/10,000 per kill. The same item from two monsters counts as two entries |
| Quest unlocks | 41 | quest rewards | guaranteed |
| Barter drops | 4 | successful Barter actions | almanac line T1 1/4,000 → 1/1,000, line T2 1/20,000 → 1/5,000 |
| Feeble–Ancient Dungeons | 5 × 18 | raids | 16 rares at 1/100, 1/200, 1/400, 1/800, 1/1,600 per finished run; glyph (time) and tablet (run count) milestones |
| Chaos Dungeon | 140 | endless raid | 14 wave and time milestones; 126 specials, tools and materials with server-side rates |
| The Fortress | 90 | skilling raid | 14 Banner and Ledger milestones; 76 rares with server-side rates (one roll per cleared wave) |
| Alms rewards | 24 | Alms levels 5–120 | guaranteed |
| Quests | 200 | completing quests | guaranteed; level and quest requirements listed |

## Known gaps

- **202 rates are server-side.** These are the Chaos Dungeon specials, tools and materials (126) and the Fortress rares (76). The game only sends their odds during a run (`rareOdds`), so `one_in` is blank. Band and starting wave are listed for each. The planner already records these from real runs (`knowledge.chaos`, `rr.cal.rare`).
- **Fortress rares, measured 7 Dec 2026:** the live odds per cleared wave are 0.0002381 × waves into the band (T1 matched waves 1–11 exactly). The game says they rise to a maximum and then stay flat; the constant `GAUNTLET_RARE_CAP_L = 64` very likely puts that maximum at 64 waves (1.52%). Still to confirm from a deeper run: the cap, and how a band hit picks among the band's items. Details: `/mnt/project-files/fortress/2026-12-07-fortress-measurements.md`.
- **460 crafting and brewing level requirements are inferred** from the item tier using the game's `TIER_LEVELS` (1, 10, 20 … 90, 99). They are marked "level inferred" in `requirements`. Gathering and processing levels come straight from the map nodes.
- **Treasure Scroll (Bard) rows:** the game gives these no item name or fixed rate. The first scroll of each tier counts.
- **Holiday pets** appear in the log but do not count toward the total, so they are left out.
