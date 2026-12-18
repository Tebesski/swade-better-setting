# Better Setting

## Powers compendiums

Enable **Savage Worlds Adventure Edition Core Rules** and/or **Savage Worlds Fantasy Companion**. When the active GM joins, Better Setting creates a separate Item compendium for each enabled book. Open them from **Better SWADE Compendium → Powers**. **Import missing powers** adds missing entries while preserving any edits to existing copies. Each item has its own Foundry icon and keeps its official rules and actions. The published release contains the automation code. Each world gets its own copies from its installed books through Foundry's compendium API.

The installed SWADE 5.4 Core pack has 54 Powers. The Fantasy Companion pack has 70 and includes all 54 Core Powers. The new cast automation goes on the Companion copies. The Core copies retain their native actions and effects. Enable **Better Powers**, **Better Templates**, and **Better Effects** for the automated casting, placement, and resistance workflows.

| Power or workflow | Automation |
| --- | --- |
| Published modifiers | Fixed costs are available in the cast dialog. Where the rule has an unambiguous per-recipient or per-unit cost, the picker offers one to ten. The rules remain available for other quantities and special prices. |
| Power Point spending | Native casting dialogs debit the selected total for Companion compendium copies on success, or one point on failure. No Power Points casts use the Better Powers penalty. SWADE Tools continues to handle casts through its own dialog. |
| Bolt | Damage and Greater Bolt are mutually exclusive. Raised damage, Heavy Weapon, and the two-die Rate of Fire option use the selected cast. |
| Blast and Burst | Better Templates places the area and rolls shared damage. The damage option and raise apply to the template. Blast supports its free Small Blast and paid Large Blast. Burst offers Cone and Stream. |
| Blind | Apply the cast's effect to individual targets or recipients of a paid template. Vigor recovery removes the penalty in steps, according to the roll. Strong adds its recovery penalty. |
| Damage Field | Attach the field to the recipient. Damage triggers at the end of that recipient's turn for tokens inside, using the selected damage variant. The recipient is excluded, and the Medium Blast variant also excludes the caster. |
| Arcane Protection, Protection, Deflection, Fly, Burrow, Wall Walker, Darksight, Farsight, Invisibility, Environmental Protection, Relief | Reuses the Better modules' timed effects, raise handling, and roll modifiers. Arcane Protection also applies the Greater variant. Relief's Recover uses the native status action and Numb applies the one-hour penalty reduction. |
| Banish, Havoc, Fear, Slumber, Stun | Area placements provide the applicable resistance roll. Use the result to adjudicate movement, collision damage, Fear Table outcomes, and conditional statuses. |
| Light/Darkness | Creates a timed light or darkness region. A raised Darkness uses the campaign's Pitch Dark threshold. |
| Confusion and Entangle | Applies the selected or raised condition through the cast card. Entangle stays active until broken. Greater Confusion's separate Shaken result uses the native status action. |
| Beast Friend, Disguise, Intangibility, Mind Link, Scrying, Speak Language | Timed, flagged effects track the active cast. Eligibility, linked participants, information, and special interactions still depend on the scene. |
| Time Stop | Rolls and records the number of extra turns on the cast card. The GM conducts those turns and decides when the power ends. |
| Summon Ally and Mystic Intervention | Summon Ally prices the servant and fixed-cost upgrades. The GM checks rank, chooses the creature, and handles any additional summons. Mystic Intervention redirects ordinary cast attempts to its Ritual Magic requirements. |

The native actions remain available for weapon-specific Smite, Healing, status selection, and other published workflows. Some Companion actions use macros from the official Core Rules module. The GM still chooses recipients and decides summons and forms, narrative information, object and scene changes, ritual requirements, and exceptional modifier interactions.

## Bestiary imports

The Bestiary browser lists NPCs from visible compendiums. Source filters include their owning package. Each drop onto the Actors directory or canvas imports a fresh actor with its own UUID and opens its sheet. Drops on the canvas also create a token for that new actor.
