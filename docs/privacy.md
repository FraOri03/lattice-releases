# Privacy, and what Lattice counts

The decision phase 23.10 exists to make, the reasoning behind it, and what
follows from it. The decision is the artefact; the implementation is small.

## The decision

**Local-only counters. Nothing about how anybody uses Lattice leaves their
device, and no analytics service is added — first-party or otherwise.**

## Why, given that this makes some questions unanswerable

Every instinct about onboarding says *measure the funnel*. Three options were
open, and 23.10 named them:

1. **Measure nothing.** Consistent, free, and today's state by default rather
   than by choice.
2. **Local-only counters.** The app records its own progress in the record 23.8
   owns; the user can see it and clear it; nothing leaves the device. Answers
   "did *this* user finish onboarding" and never "do users in general".
3. **First-party aggregate events** to the Supabase instance phase 17 landed.
   No third party, no SDK, no cross-site identifier, a fixed event list, opt-out
   honoured — and, given this audience, opt-*in* worth considering even though
   it costs most of the data.

Option 3 is the only one that answers the questions this phase actually asks.
It is also the only one that contradicts the page immediately above the sign-in
button. The portal shipped in 23.1 says, in the section on what leaves the
device:

> No analytics service, no advertising identifier, and no outside script on this page.

A product whose pitch is that the work stays on the machine cannot bolt a
telemetry pipeline onto the first screen a visitor sees and keep that sentence.
It could *change* the sentence — "we collect these six events, here is the list,
here is the switch" — and that would be honest too. It would also be a different
product promise, made for the sake of a funnel measurement on a product that has
not cut a release, and it is not one this phase should make on the way past.

So: **option 2**, with option 3 written down here rather than discarded, and the
conditions under which it could be revisited stated below.

Option 1 was rejected for one reason: it is indistinguishable from option 2 from
the outside, and it leaves the user unable to answer "what has Lattice recorded
about me?" with anything but "nothing, probably". A visible, clearable, local
list is a stronger privacy position than an absence nobody can inspect.

## Outside code, and when it runs

Vercel Speed Insights was rendered by `App.tsx` until 40.3, while this page said
no analytics service was added. It is gone, and a test keeps it gone. What is
left is code a feature needs, loaded when somebody uses that feature:

| Code | From | When |
| --- | --- | --- |
| Google Identity Services | `accounts.google.com` | connecting a Google account |
| FFmpeg's core | `cdn.jsdelivr.net` | converting a video, and only if its bytes match a pinned digest (40.6) |

## What is counted

Seven counters, and this list is exhaustive. They live in the vault, beside the
projects, namespaced per account by `lib/storage/vaultScope`, and are declared
in `store/onboardingStore` as `OnboardingCounters`:

| Counter | Increments when |
| --- | --- |
| `portalSeen` | the portal is opened by a signed-out visitor |
| `signedIn` | Lattice is opened with an account signed in |
| `starterCreated` | the starter project is created |
| `starterDeleted` | the starter project is deleted |
| `tourFinished` | the first-look notes are finished or dismissed |
| `setupFinished` | the set-up reminder on Home is completed or dismissed |
| `sessions` | Lattice is opened |

Each is an integer. There is no timestamp, no ordering, no session id, no device
id, and no free text. `onboardingCounters.test.ts` asserts the shape: every
value is a number, and the key set is exactly the seven above.

**Never recorded, and structurally so:** titles, document content, file names,
addresses, project ids, IP addresses, user agents, or anything that could
identify a person or a piece of their work. There is no field one could occupy.

## The controls

Settings → Security → *What Lattice counts*:

- the seven counters, with their current values, in the user's language;
- **Stop counting**, which stops the increments rather than hiding them;
- **Clear these counters**, which sets them all to zero.

Turning counting off changes nothing about how Lattice works. Nothing in the
product branches on a counter, and nothing is gated by one — the counters are
read by the settings panel and by nothing else.

"Forget this device" (Settings → Security) removes them along with the rest of
the vault, because they are part of it.

## What this means for the questions 23.10 asked

The five questions, and what a local-only answer can do with each:

| Question | Answerable? |
| --- | --- |
| Do visitors to the portal sign in? | Per person, on their own machine. Not in aggregate. |
| Do new accounts open a second surface? | Yes — `toured` records which surfaces have been opened. |
| Is the starter project kept or deleted? | Yes — `starterCreated` and `starterDeleted`. |
| Is the tour finished or dismissed? | Yes — `tourFinished`, and `toured` distinguishes the two. |
| Do they come back? | Yes, for one person — `sessions`. |

Four of the five are answerable for an individual and none is answerable across
people. That is the cost of the decision, and it is stated here rather than
discovered later.

## Success criteria for phase 23, written before any data

Fixed now, so the numbers are not read backwards into whatever they happen to
show. These are **product** criteria, judged by inspection and by asking people
directly — not by a dashboard, which is the point:

1. A person who has never seen Lattice can say what it is after one screen of
   the portal, without signing in.
2. A new account's Home is never a screen of zeroes.
3. Nobody has to be told that Split is a layout and Graph is a view; the tour
   says both, in place, and can be dismissed permanently in one action.
4. A guest who signs in is told what happened to their work, in both outcomes.
5. Nothing from this phase is still on screen in the fifth session.
6. No claim on the portal is contradicted by five minutes of use.

## If option 3 is ever revisited

The conditions, so that a later phase does not have to relitigate this one:

- the portal's privacy paragraph is rewritten first, not afterwards;
- the event list is in this document before any code sends anything;
- collection is **opt-in**, and the product is identical either way;
- events carry no identifier that survives a page load, and no content;
- the endpoint is Lattice's own — no third-party SDK, under any framing;
- deletion is honoured, and the control to delete is in Settings beside this one.

Nothing in the current implementation stands in the way of that; the counters
are local because they were chosen to be, not because there is nowhere to send
them.

## The Windows program's question

The program (47.7) asks `lattice-apps.com` whether there is a newer version, when it opens and every four hours. It is a
request for one public file: it carries no account, no identifier and nothing about the work, and Lattice keeps no record
of it. Like any request, it shows an address on the network to the site and to GitHub, where the file is. Settings,
Program stops it. Signed in (47.2), it also asks what the site would, with the same account; the session is kept on the
PC, encrypted by Windows. The key of an encrypted vault (48.6) is sealed by Windows too, and sent nowhere. On a Mac both are sealed with a key in the Keychain. The readings of the PC's performance (47.6) never leave the program. Drive's
folder on the PC (47.9) is looked for so it can be offered, read only after a yes, and never written.
A project saved in an `.ocs` file (47.4) goes where the user says and nowhere else. Anybody who has the file can read it. The
members, the addresses of people, comments, tokens and keys are not in it (what is left out).
ComfyUI (47.10) is started only after a yes, and what goes to it stays on the PC. The models it lacks come from the
sites that publish them, Hugging Face and GitHub, and only when one is asked for; those sites see a request like any other.

An AI app connected to Lattice (47.11: ChatGPT, Claude, Qwen) reads from it what it needs to answer, and that goes to the
app's maker, under the terms of the account used there. Nothing is connected until its button is pressed, and the token
made then ends after 90 days, or when it is disconnected. A Qwen key of the user's own, on the site too, sends the text
of an AI action to Alibaba Cloud in Singapore, by way of Lattice's server, which does not keep the key.
