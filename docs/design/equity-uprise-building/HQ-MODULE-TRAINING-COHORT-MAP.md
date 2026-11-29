# Equity Uprise HQ: module, training and cohort map

**Status: pre-work, with the first slice now wired on a branch** (F4 recording booth and the synthetic F1 → F5 → F6 exercise; see [HQ-STATION-WIRING.md](HQ-STATION-WIRING.md) for the live / gated / not wired register). Every other station still has no launch link. Existing means verified in repository source, not deployed or accessible on a live account. Do not move rooms, render assets, or edit the active HQ interior branch for this change.

## One building, two ways in

The screen registry already links 148 physical surfaces to phone-first app shells via stable screen, room and mesh identifiers. Existing sandbox labs and evidence runtime already define what a learner can do. Add this small integration map above those authorities, not a second screen registry or a replacement lab engine. On the web, use a light floor-by-floor scroll with a sticky elevator list and a direct link to each station. In 3D, clicking the matching screen opens the same station, then **Return to building** restores that room. Floor and station names and links must agree across both views. No 3D or animation is required to use a station on phone. Respect reduced motion, keyboard focus, back navigation, and 390 px width.

Default to one lead module per level. Give supporting modules named rooms with one registered home; do not rename or move canonical rooms to fit web navigation.

| Level | Lead module and supporting modules | First useful lab or activity |
| --- | --- | --- |
| B1 Technical Operations | System/compute and AI | Observe a cloned outage, write a shift handoff. Crew dashboard access does not change B1's staffed-floor canon or expose production credentials, cameras, or controls. |
| F1 Arrival / Intake | Home; Health and support as a separately reviewed room | Directory, orientation, Development Passport, fictional intake with synthetic records. Public previews never reveal personal details. |
| F2 Public Forum | News; Shop as a proposed showroom | Compare evidence sources, run a public briefing, troubleshoot a cloned forum connectivity fault. |
| F3 Fellowship / Network | Cohorts; Missions | Opportunity board, mentor assignment, consenting interview and team brief. Actual enrollment, cohort and membership must come from the existing platform. |
| F4 Media / Culture | Music; Movies, Creator Studio and Portfolio | Listening and screening walls; select the existing recording-room screen and open the correct signed-in Creator Studio project. Existing screen opens the owner-gated Media Studio sandbox. Leave the recording product target unset until a real private media project launch is verified; the profile and website builder is not the recording product. |
| F5 Policy / Proof | Research and Analytics | Review sources, provenance, consent and uncertainty; submit a reviewable packet. Separate simulation evidence, real research notes and the public showcase. |
| F6 Institutional Command | Halo; separate PRIM2 and Games surfaces | Facilitated severe-weather decision/debrief. Halo and PRIM2 remain separate planned surface bindings, not aliases for the briefing display or for PRIM3. |
| L7 Roof / Mobility Portal | Travel; Globe/World entry | Departure board, accessible destination selection and return. Preserve the existing destination registry and routing contract. The full Globe stays on its existing site surfaces; L7 is another doorway, not a move. |

## Roles, sessions and cohort evidence

Use the existing M Account, tenant authorization and each target module's server checks. Station IDs are display and navigation keys, never authorization. No session token in a deep link, no shared credential in an in-world screen, and no URL that allows a client-chosen tenant or actor to bypass membership. Route into the target after sign-in and re-check access there; return only to a validated HQ location. If unavailable, show a plain blocked state rather than a fake launch. Do not make private station data visible via guest markup.

Start with an owner/facilitator control to bind or disable a station, select an existing scenario/version, assign a cohort or project, preview as the intended role, and review evidence. This contract lists intended access classes, not new global roles. Cohort membership gates assignment and submissions in addition to a signed-in account. Progress belongs to actor + tenant + cohort (or project) + assignment + scenario version; use the existing evidence/runtime authority for attempts, rubric, replay, and read restrictions. An external course, local sandbox competency, prior-official roster, and mentor-approved project outcome are separate statuses. No credential or affiliation is granted here. Simulation stays synthetic, sandbox-only and unable to actuate live hardware.

Initial track candidates: Globe Engineering, Mission Design, Creative Studio and Civic Research. These labels do not create or enroll a cohort. Keep the historical roster, the proposed summer cohort and Founder 40 separate. For hands-on labs, start from an asset with documented manufacturer reference and rights, a small task, a resettable fault or learning objective, observable evidence, and a debrief. No live systems or official certification claim.

## First vertical slice and release gate

1. Owner assigns the F4 recording-room station to a private test project; select the existing studio integration only after confirming its server-side authorization. Guests can see an approved neutral directory sample, never the take.
2. Open the same station from the scroll and 3D, on a phone and desktop. An authorized participant can create or reopen the same consented test take. A second authorized device can reopen the saved work. Missing or revoked project access and missing consent fail closed.
3. In parallel with station design, keep an independent synthetic F1 intake to F5 mentor evidence demo, then add the F6 facilitator debrief. Verify direct navigation, one evidence record across views, and tenant separation before cohort launch.

Audit references: [screen authority](SCREENS-AND-SCREEN-APPS-SPEC.md), [sandbox runtime](LAB-RUNTIME-SPEC.md), [roof contract](FLOOR-07-ECOSYSTEM-ROUTING-CONTRACT.md), [asset references](MANUFACTURER-MODEL-REFERENCES.md), [instructional federal training mapping](../equity-uprise-development/FEDERAL-TRAINING-BINDINGS.json), [existing cohort reconciliation](../../action-network/EQUITY-UPRISE-COHORT-RECONCILED.md), and [Founder 40 proposed curriculum](../../ACTION-NETWORK-FOUNDER-40-CURRICULUM.md). The v2 interior files under review in PR #874 are a visual source; the proposed map deliberately does not claim its new mesh nodes are bound. This planning contract has no registered consumer and does not change production.
