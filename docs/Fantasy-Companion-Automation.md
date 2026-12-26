# Fantasy Companion automation

Reviewed the installed Fantasy Companion 14.0.1 against SWADE 6.0.4. The module supplied 18 compendiums and 1,068 top-level documents. The review checked native actions, embedded effects, grants, power templates, and package scripts. The runtime integration uses the official items and existing Better modules.

## Running the integration

Enable the official Fantasy Companion and Better Setting. The **Fantasy Companion automation** world setting appears and starts enabled. Better Combat supplies attack and defense changes, Better Powers supplies cast effects, Better Templates places areas and Evasion requests, and SWADE HUD exposes the additional actions. The installed module remains the source for item data, descriptions, images, and native actions. New cast defaults apply to official powers identified by their compendium source. Existing custom Better Powers effect configurations take precedence.

## Using both rulebooks

In Better Setting browsers, an accessible Fantasy Companion entry takes priority over a matching Core entry. This applies to items and NPCs. All 54 Core powers have matches in the installed Companion. The Core Wizard Edge and the Companion Wizard Arcane Background are different choices. Original packs, world items, and custom settings remain intact.

Use **Apply Effect** on the target row. A failed or missing cast opens a review. Shift-click to review a successful cast and change its result or modifiers for that application. Automatic triggers still check the actual roll. To apply an effect directly, target tokens you own and use **Apply effect without rolling** in the owned power’s Properties. This spends no PP and creates no roll. Check PP manually after an insufficient-points warning.

Update Better Setting, Better Effects, Better Powers and Better Templates together. On Forge, refresh the client after updating. A local browser test checks separate versioned module locations. Live Forge, client permissions in a real multiplayer game, and the host's caching still need a smoke test.

## Coverage by pack

| Pack | Entries | Native structure found |
| --- | ---: | --- |
| Edges | 111 | 20 with embedded effects, 24 with grants, and 2 with additional actions |
| Hindrances | 13 | 2 with embedded effects |
| Abilities | 46 | 8 with embedded effects, 2 with grants, and 1 with an additional action |
| Gear | 206 | 18 with embedded effects, 27 with grants, and 17 with additional actions |
| Armor and shields | 37 | 3 with embedded effects, 4 with grants, and 1 with an additional action |
| Weapons | 95 | 5 with embedded effects, 4 with grants, and 64 with additional actions |
| Powers | 70 | 54 match Core power names and 53 share identifiers. 35 have additional actions and 5 have embedded effects. |
| Ancestries and ancestry abilities | 125 | 66 with embedded effects and 29 with grants |
| Bestiary and archetypes | 304 | 5,535 embedded Items and 485 embedded Active Effects |

The Companion also ships macros for treasure, downtime, Energy Drain, Martial Flexibility, Boost/Lower Trait, and icon replacement. Its own runtime handles Adventure Deck integration and backpack and magic-bag weight in the standard inventory. The Bestiary Browser already searches visible Companion actor packs, and the Item Browser searches its Item packs.

## Edges and Hindrances

| Rule | Automation | Table input |
| --- | --- | --- |
| Double Shot and Improved Double Shot | A readied regular bow or an Athletics throwing weapon gets a Double Shot action. The native pool rolls two skill dice and the usual Wild Die without Recoil. The action checks the active actor and its per-turn allowance. It spends two named arrows under native ammo management or two units from the thrown weapon stack. | Use one target for this workflow. Set unusual bows up with the Better Effects `regular-bow` flag. Track ammunition at the table if native ammo management is off. |
| Formation Fighter | The Edge contributes +1 to SWADE’s native Gang Up calculation, including attacks by nearby allies. The native cap and defender cancellation remain in effect. | Use friendly and hostile dispositions to represent sides. |
| Shield Wall | Better Combat checks for a readied medium or larger shield and counts up to two adjacent allies with the Edge. It uses the resulting Parry as the target number. A manually enabled native Shield Wall bonus takes precedence. | Special shields with unusual stats may need manual handling. |
| Missile Deflection | Eligible ranged attacks use Parry if the defender has a readied melee weapon or Martial Artist and has line of sight. The `physical` flag covers explicitly physical power trappings. | Awareness and unusual trappings may need adjudication. |
| Arcane Barding | The Edge offers a control to grant the targeted animal +2 Toughness. It uses one named effect on the animal. | Choose an eligible animal you control. For unusual creatures use the `animal` flag. |
| Uncanny Reflexes and Fencer’s Shirt | Waives the ordinary −2 in HUD Evasion and configured Better Templates Evasion. Offers a −2 Evasion roll against the Companion versions of Blast, Burst, or Confusion when placed from a successful cast. | Resolve the result with the table’s template damage or effect workflow. Other unusual area attacks can use configured Better Templates Evasion. |
| Pack Tactics and All-Around Vision | Pack Tactics enables SWADE’s native Fighting damage bonus from Gang Up. Better Combat removes one point of Gang Up against a defender with All-Around Vision. | The other benefits of All-Around Vision require the table to identify a Sneak Attack or a specific Notice resistance roll. |
| Savagery and Opportunistic | Keep the Companion’s native flags. Better Combat reads the native Wild Attack damage amount and avoids adding a second Wild Attack modifier when the native effect already applied it. | Use one version of each Edge when mixing setting packs. |
| Arcane Backgrounds | The fourteen named Companion backgrounds receive distinct Better Powers entries and their printed starting Power Points. Two backgrounds can use the same skill. | Assign existing powers that were imported with a blank Arcane field. Existing named entries keep their associations. Choose granted powers and domain restrictions at the table. |
| Arcane Sensitivity | Normal or major penalty on resistance rolls tied to a Power. The `power-resistance` flag covers a supernatural ability represented by a non-Power item. | Tag supernatural creature abilities when the GM wants them to count. |
| Armor Interference | Applies −4 to casts. Medium and heavier armor or shields qualify. Major also includes leather-grade armor. | Classify unusual equipment yourself. Restrictions on non-roll abilities of an Arcane Background remain a table choice. |
| Material Components and Talisman | The `missing-components` and `missing-talisman` actor flags apply their cast penalties. A critical casting failure while the Talisman is missing adds Stunned through Better Effects’ roll context. | Set and clear the flags when the fiction changes. |
| Other Hindrances | Doomed retains its native Soak modifier. Jingoistic retains the Companion’s conditional effects. | Cultural scope, supernatural curses, roleplaying obligations, and the skill chosen for Blunderer need explicit table input. Grim also needs the source of the insult and its replacement or expiry. |

## Gear, Powers, and Effects

| Rule | Automation | Table input |
| --- | --- | --- |
| Antitoxin | Use one vial on yourself or an owned targeted actor. Applies a one-hour +4 on poison resistance. | For a custom roll include `poison-resistance`. |
| Smokestick | Places a Medium Blast with Dark illumination through Better Templates. Uses one item on placement and expires after one minute. | Delete the region after a round if a strong wind disperses it. |
| Elf Goggles and Goggles of Revelation | Apply readied gear’s printed lighting or invisible-target relief in supported Better Combat and Better Effects rolls. | Better Effects’ `invisibility-revealed` flag represents mud, water, rain, or another giveaway. |
| Cloak of Protection, Cloak of Invisibility, and Spider Boots | Readying the cloak supplies +2 Toughness or the minor visual attack penalty. Readied boots grant the `wall-walker` flag for movement rules. Matching spell benefits take precedence over the cloaks’ bonuses. | Set up token visibility for noncombat uses. The GM determines eligible surfaces and moves the token accordingly. |
| Thieves’ Tools | The `pick-lock` roll flag applies the normal Thievery penalty when the actor has no carried set. | Mark lockpicking rolls with `pick-lock`. Other Thievery rolls are unaffected. |
| Innate vision | Night Vision and Blindsense remove illumination penalties. Dark Vision and Echolocation apply measured relief within 10 inches. Blindsense also ignores the Invisibility attack penalty. | Use `cannot-hear` when circumstances prevent Echolocation. The canvas still uses the token’s configured sight and detection modes. |
| Protection and Fly | Protection uses armor on success and Toughness on a raise. Fly sets flying Pace and offers Swift Flight at its printed cost. | Flight restrictions beyond Pace, such as running while in flight, are adjudicated by the table. |
| Darksight, Farsight and Deflection | Darksight applies lighting relief with raised and Greater variants. Farsight reduces attack range penalties when eligible. Deflection applies −2 to the chosen attack type, or both on a raise. | Choose melee or ranged in the cast modifier picker for Deflection. Melee is the default. |
| Invisibility | Applies success or raise penalties to visual attacks. Better Effects flags and the supported senses adjust the penalty. The extended duration variant ends on a weapon attack or a hostile cast. | Hidden movement, Notice outside an attack, neutral targets, and unusual supernatural senses require a declaration. Use `hostile-power` when hostility isn’t evident from token sides. |
| Blind | Applies the severity suggested by the cast result, with the optional Strong penalty. Prompts for the victim’s Vigor at end of turn and steps down or removes the effect on success or raise. | Use the manual resistance controls outside an encounter. Include `requires-sight` or `nonvisual` when the nature of a custom roll is unclear. |
| Burrow and Wall Walker | Burrow provides the appropriate movement speed. Wall Walker grants +4 on flagged Athletics climbing checks. | The GM determines eligible surfaces, forced movement, running, and whether the character is on a wall. |
| Relief and Environmental Protection | Choose Numb or select conditions to remove with Recover. Environmental Protection supplies a one- or eight-hour marker. | Check ongoing causes, environmental hazards and energy types. |
| Arcane Protection | Hostile cast and power damage penalties are 2 or 4, rising to 4 or 6 with Greater. Arcane Resistance stacks separately. | Mark exceptions to disposition with `hostile-power` or `friendly-power`. |
| Boost/Lower Trait and Smite | Choose the recipient’s trait or weapon. Smite adds damage to that weapon. Improved Arcane Resistance can remove only the magical portion of ordinary weapon damage. | Confirm a weaker replacement if intended. |
| Sloth/Speed | Changes Pace. Raised Speed suppresses Running penalties. Quickness reduces the multi-action penalty by 2. | Choose the appropriate variant. |
| Sneak Attack and Assassin | Better Effects checks Vulnerable or The Drop per target. Sneak Attack replaces the ordinary +2 with an acing d6 for eligible weapon attacks. | Declare The Drop when applicable. |
| Additional Recipients | The casting picker prices up to ten extra recipients on 22 Companion powers. The cost flows into Power Points or the No Power Points penalty. | Select eligible recipients and match the count to the modifier. Use manual costs for higher counts, the Speed-only modifier, and Boost/Lower Trait, whose installed heading and rule text give different prices. |
| Official actions and effects | Preserve the native actions for Energy Drain, Boost/Lower Trait, Smite, Healing, Warrior’s Gift, ranged attacks, and resistance rolls. Preserve existing embedded status and transfer effects. | Choose official damage or resistance variants as appropriate. |

## Remaining automation

- **Next mechanical work** includes Close Fighting, Defender, traps, Scorch, venom onset and recovery, and item-specific charge pools. These need more than generic signed modifiers. Their rules depend on an exact opponent, a reaction decision, a qualifying weapon, the order of poison rolls, or a specific resource.
- **Spell workflows** still include Prepared Powers and rituals, Battle Magic, Sanctuary, summons, forms, trigger-based hazards, and full paid target-count enforcement. The caster or GM currently chooses components, qualifying creatures, destinations, and permanent changes.
- **Inventory and money** still need an explicit bridge for Grid Inventory’s Bulk and the Companion’s weight discounts. Use the Better Money workflow in a multi-currency world. The official downtime macro writes the native single-currency field.
- **Treasure and downtime** already have official macros and RollTables. Haven covers stronghold workflows. Pricing, crafting projects that rely on bespoke ingredients, unusual relics, and campaign-scale outcomes such as Wish or Mystic Intervention require table input.
