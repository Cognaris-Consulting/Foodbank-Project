"""What to do next with a donor, what to say, and who promised to give.

Three things for each card, worked out only from the loaded export and the board's own activity log:

    next_step_detail()  {"action": "call" | "email" | "card" | "wait", "text", "why"}
    talking_points()    up to three short sentences a caller can glance at
    promises_by_donor() who said they would give, and when to follow up

Staff notes are never read here. Nor are home value or any other capacity sign.
"""

from __future__ import annotations

from .formula import MONTHS, add_days, days_between, dollars, short_date, _has_words

# ------------------------------------------------------------------ promises

# With no follow-up date given, a promise is followed up this many days after the conversation.
PROMISE_FOLLOW_UP_DAYS = 30
# "Will give at year end" in the export: follow up on this day of that year (month, day).
YEAR_END_FOLLOW_UP = (12, 15)
# A promise whose follow-up date is more than this many days past is forgotten: it is old news, not a reminder.
PROMISE_FORGET_DAYS = 180


def _promise_from(c: dict) -> tuple[str, str] | None:
    """(source, follow-up date) when this contact records a promise to give, else None."""
    if c.get("promise"):
        return "board", c.get("follow_up_on") or add_days(c["date"], PROMISE_FOLLOW_UP_DAYS)
    if c.get("source") == "board" or not _has_words(c.get("outcome") or "", ("will give",)):
        return None
    month, day = YEAR_END_FOLLOW_UP
    year_end = f"{c['date'][:4]}-{month:02d}-{day:02d}"
    if _has_words(c.get("outcome") or "", ("year end", "end of year", "end of the year")) and c["date"] < year_end:
        return "export", year_end
    return "export", add_days(c["date"], PROMISE_FOLLOW_UP_DAYS)


def promises_by_donor(contacts: list[dict], gift_dates: dict[str, list[str]], as_of: str) -> dict[str, dict]:
    """The open promise for each donor: {"promisedOn", "followUpOn", "source", "due"}.

    Only the latest promise counts. A money gift dated on or after the day of the promise closes it (a gift made
    the same day as the call is the promise kept). `due` is True from the follow-up date on."""
    latest: dict[str, dict] = {}
    for c in contacts:
        if c["date"] > as_of:
            continue
        found = _promise_from(c)
        if found is None:
            continue
        source, follow_up = found
        held = latest.get(c["constituent_id"])
        if held is None or c["date"] >= held["promisedOn"]:
            latest[c["constituent_id"]] = {"promisedOn": c["date"], "followUpOn": max(follow_up, c["date"]), "source": source}
    # Once the follow-up date has come, a call, email, letter or meeting logged on the board that reached them is the
    # follow-up: the promise is closed, and the usual quiet period and next-step rules take over. A try that did not
    # reach them leaves it due (next_step_detail then says what was tried).
    followed_up: set[str] = set()
    for c in contacts:
        p = latest.get(c["constituent_id"])
        if (p is not None and c.get("source") == "board" and c["date"] <= as_of and c["date"] >= p["followUpOn"]
                and c["date"] > p["promisedOn"] and c.get("reached") is True and not c.get("promise")
                and c.get("contact_kind") in OUTREACH and not str(c.get("kind", "")).startswith("thank-you")):
            followed_up.add(c["constituent_id"])
    out = {}
    for cid, p in latest.items():
        if cid in followed_up:
            continue
        if any(d >= p["promisedOn"] for d in gift_dates.get(cid, ())):
            continue  # the gift came: promise kept
        if days_between(p["followUpOn"], as_of) > PROMISE_FORGET_DAYS:
            continue
        out[cid] = {**p, "due": p["followUpOn"] <= as_of}
    return out


def promise_text(p: dict) -> str:
    if p["due"]:
        return f"Said on {short_date(p['promisedOn'])} they would give; no gift yet"
    return f"Said on {short_date(p['promisedOn'])} they would give; follow up on {short_date(p['followUpOn'])}"


# ----------------------------------------------------------------- next step

OUTREACH = ("call", "meeting", "tour", "email", "mail")
WRITTEN = ("email", "mail")  # an email or a letter: "writing to them"
# Days to leave between two calls that did not get through.
CALL_AGAIN_AFTER_DAYS = 3
# Days to wait for a gift after a good conversation before following up.
REACHED_FOLLOW_UP_DAYS = 30
VERB = {"call": "Call", "email": "Email", "card": "Send a card"}

# THE RULES, first match wins. Easy to change: each line is
#   (name, when it applies, the ways to reach them in order of preference).
# The first way in the list that is allowed for this donor is chosen (a phone number is needed to call and calling
# must not be ruled out; the same for email; a card needs only "do not mail" to be off). The words shown for each
# rule are in _words() below. "Since" means since the last time they were reached or gave, whichever is later.
NEXT_STEP_RULES = [
    ("promise_open",    lambda h: h["promise"] is not None and not h["promise"]["due"], ["wait"]),
    ("promise_due",     lambda h: h["promise"] is not None, ["call", "email", "card"]),
    ("calls_and_mail",  lambda h: h["calls"] >= 2 and h["written"] >= 2, ["card", "call", "email"]),
    ("two_written",     lambda h: h["written"] >= 2, ["call", "card"]),           # CEO: "If I've been emailing, the next step is a call."
    ("two_calls",       lambda h: h["calls"] >= 2, ["email", "card"]),
    ("one_call",        lambda h: h["calls"] == 1, ["call", "email", "card"]),     # try once more, a few days later
    ("one_written",     lambda h: h["written"] == 1, ["call", "email", "card"]),
    ("reached_no_gift", lambda h: h["reached"] is not None, ["call", "card", "email"]),
    ("nothing_tried",   lambda h: True, ["call", "email", "card"]),
]


def allowed_ways(d: dict) -> dict[str, bool]:
    return {"call": d.get("has_phone") is True and d.get("do_not_call") is not True,
            "email": d.get("has_email") is True and d.get("do_not_email") is not True,
            "card": d.get("do_not_mail") is not True}


def history_since(contacts: list[dict], last_gift: str | None) -> dict:
    """Counts the tries since the donor was last reached or last gave. `contacts` are this donor's, oldest first,
    with contact_kind and reached. Thank-you calls and letters are not tries."""
    outreach = [c for c in contacts if c["contact_kind"] in OUTREACH and not str(c.get("kind", "")).startswith("thank-you")]
    reached = None
    for c in outreach:
        if c["reached"] is True and (last_gift is None or c["date"] >= last_gift):
            reached = c
    start = max([x for x in (last_gift, reached["date"] if reached else None) if x], default="")
    tries = [c for c in outreach if c["date"] >= start and c is not reached and c["reached"] is not True]
    calls = [c for c in tries if c["contact_kind"] == "call"]
    written = [c for c in tries if c["contact_kind"] in WRITTEN]
    voicemail = bool(calls) and _has_words(calls[-1].get("outcome") or "", ("voicemail", "voice mail", "vm", "left message", "left a message"))
    return {"reached": reached, "calls": len(calls), "written": len(written), "lastTry": tries[-1] if tries else None,
            "lastCall": calls[-1] if calls else None, "voicemail": voicemail,
            "writtenWord": "email" if all(c["contact_kind"] == "email" for c in written) else "letter or email"}


def _plural(n: int, word: str) -> str:
    return f"{'one' if n == 1 else 'two' if n == 2 else n} {word}{'' if n == 1 else 's'}"


def _words(rule: str, action: str, h: dict, as_of: str) -> tuple[str, str]:
    """(text, why) for a rule and the way chosen."""
    verb = VERB.get(action, "Wait")
    p = h["promise"]
    if rule == "promise_open":
        return (f"Wait until {short_date(p['followUpOn'])}: they said they would give",
                f"They said on {short_date(p['promisedOn'])} they would give, so they are left alone until {short_date(p['followUpOn'])}.")
    if rule == "promise_due":
        tried = h.get("promiseTries") or []
        if tried:
            last = tried[-1]
            how = {"call": "call", "email": "email", "mail": "letter"}.get(last["contact_kind"], "try")
            return (f"{verb}: follow up on their promise ({'one try' if len(tried) == 1 else f'{len(tried)} tries'} since {short_date(p['followUpOn'])}, not reached)",
                    f"They said on {short_date(p['promisedOn'])} they would give, and no gift has arrived since. The {how} on "
                    f"{short_date(last['date'])} did not reach them, so try {'another way' if action != last['contact_kind'] else 'again'}.")
        return (f"{verb}: follow up on their promise",
                f"They said on {short_date(p['promisedOn'])} they would give, and no gift has arrived since.")
    if rule == "calls_and_mail":
        return (f"{verb}: calls and {h['writtenWord']}s have not reached them",
                f"{_plural(h['calls'], 'call').capitalize()} and {_plural(h['written'], h['writtenWord'])} since they were last reached, with no answer.")
    if rule == "two_written":
        return (f"{verb}: {_plural(h['written'], h['writtenWord'])}, no reply",
                f"Writing has not worked: {_plural(h['written'], h['writtenWord'])} with no reply, so try {'a call' if action == 'call' else 'a card'}.")
    if rule == "two_calls":
        return (f"{verb}: {_plural(h['calls'], 'call')} not answered",
                f"{_plural(h['calls'], 'call').capitalize()} have not got through, so try {'an email' if action == 'email' else 'a card'} instead.")
    if rule == "one_call":
        what = "one voicemail" if h["voicemail"] else "one unanswered call"
        last = short_date(h["lastCall"]["date"])
        return (f"{'Call again' if action == 'call' else verb}: {what} so far",
                f"The call on {last} did not get through; one more try a few days later is worth it before switching to email.")
    if rule == "one_written":
        return (f"{verb}: one {h['writtenWord']}, no reply",
                f"After an {h['writtenWord']} with no reply, the next step is a {'call' if action == 'call' else action}.")
    if rule == "reached_no_gift":
        r = h["reached"]
        return (f"{verb}: follow up on the {short_date(r['date'])} conversation",
                f"They were reached on {short_date(r['date'])} and no gift has come in the {days_between(r['date'], as_of)} days since.")
    return (f"{verb}: nothing tried yet", "No call, email or letter is on record since their last gift.")


def next_step_detail(d: dict, contacts: list[dict], last_gift: str | None, promise: dict | None, as_of: str) -> dict:
    """{"action", "text", "why"} for one donor. `contacts`: this donor's contacts on or before as_of, oldest first."""
    h = history_since(contacts, last_gift)
    h["promise"] = promise
    ways = allowed_ways(d)
    if promise is not None and promise["due"]:
        # Tries since the follow-up date that did not reach them (one that did would have closed the promise).
        h["promiseTries"] = [c for c in contacts if c["date"] >= promise["followUpOn"] and c["date"] > promise["promisedOn"]
                             and c.get("reached") is not True and c["contact_kind"] in OUTREACH
                             and not str(c.get("kind", "")).startswith("thank-you")]
    for rule, applies, prefer in NEXT_STEP_RULES:
        if not applies(h):
            continue
        if rule == "promise_due" and h.get("promiseTries"):
            tries = h["promiseTries"]
            last = tries[-1]
            if last["contact_kind"] == "call" and days_between(last["date"], as_of) < CALL_AGAIN_AFTER_DAYS:
                again = add_days(last["date"], CALL_AGAIN_AFTER_DAYS)
                return {"action": "wait", "text": f"Call again from {short_date(again)}: follow up on their promise",
                        "why": f"They said on {short_date(promise['promisedOn'])} they would give. The call on "
                               f"{short_date(last['date'])} did not get through; leave a few days before the next try."}
            calls = sum(1 for c in tries if c["contact_kind"] == "call")
            # After two calls that did not get through, write instead; after writing, call.
            prefer = (["email", "card", "call"] if calls >= 2 else ["call", "email", "card"] if last["contact_kind"] in WRITTEN
                      else prefer)
        # Too soon to try again: leave a few days after an unanswered call, a month after a good conversation.
        if rule == "one_call" and days_between(h["lastCall"]["date"], as_of) < CALL_AGAIN_AFTER_DAYS:
            again = add_days(h["lastCall"]["date"], CALL_AGAIN_AFTER_DAYS)
            return {"action": "wait", "text": f"Call again from {short_date(again)}",
                    "why": f"The call on {short_date(h['lastCall']['date'])} did not get through; leave a few days before the next try."}
        if rule == "reached_no_gift" and days_between(h["reached"]["date"], as_of) < REACHED_FOLLOW_UP_DAYS:
            again = add_days(h["reached"]["date"], REACHED_FOLLOW_UP_DAYS)
            return {"action": "wait", "text": f"Wait until {short_date(again)}, then follow up",
                    "why": f"They were reached on {short_date(h['reached']['date'])}; give them a month to give before following up."}
        action = next((a for a in prefer if a == "wait" or ways[a]), None)
        if action is None:
            return {"action": "wait", "text": "No allowed way to reach them",
                    "why": "They have no phone or email on file that may be used, and are marked do not mail."}
        text, why = _words(rule, action, h, as_of)
        return {"action": action, "text": text, "why": why}
    raise AssertionError("the last rule always applies")


# ------------------------------------------------------------ talking points

NUMBER_WORDS = {2: "two", 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight", 9: "nine", 10: "ten"}
HOW_THEY_GIVE = {"check": "by check", "card": "by card", "online": "online", "eft": "by bank transfer", "cash": "in cash"}
KIND_WORDS = {"call": "by phone", "meeting": "at a meeting", "tour": "on a warehouse tour", "email": "by email", "mail": "by letter"}
NEW_GIFT_DAYS = 90


def _pattern(gifts: list[dict], usual_month: int | None, as_of: str) -> str | None:
    """'Gave $500 each December for three years' when the same month comes up year after year."""
    if usual_month is None:
        return None
    by_year: dict[int, float] = {}
    for g in gifts:
        if g.get("kind") != "recurring" and int(g["gift_date"][5:7]) == usual_month:
            by_year[int(g["gift_date"][:4])] = by_year.get(int(g["gift_date"][:4]), 0) + g["amount"]
    if not by_year:
        return None
    year = max(by_year)
    if year < int(as_of[:4]) - 1:
        return None
    run = []
    while year in by_year:
        run.append(by_year[year])
        year -= 1
    if len(run) < 2:
        return None
    years = NUMBER_WORDS.get(len(run), str(len(run)))
    month = MONTHS[usual_month - 1]
    if max(run) - min(run) < 0.5:
        return f"Gave {dollars(run[0])} each {month} for {years} years."
    return f"Gave each {month} for {years} years, {dollars(min(run))} to {dollars(max(run))}."


def talking_points(d: dict, s: dict, gifts: list[dict], contacts: list[dict], promise: dict | None, as_of: str) -> list[str]:
    """Up to three short sentences for the caller, most useful first. Nothing padded, nothing guessed.
    `gifts`: this donor's money gifts on or before as_of, oldest first. `contacts`: theirs, oldest first."""
    points: list[str] = []
    # 1. A promise, else the last conversation in the past year.
    if promise is not None:
        points.append(promise_text(promise) + ".")
    else:
        talks = [c for c in contacts if c["reached"] is True and c["contact_kind"] in OUTREACH
                 and not str(c.get("kind", "")).startswith("thank-you") and days_between(c["date"], as_of) <= 365]
        if talks:
            last = talks[-1]
            how = KIND_WORDS.get(last["contact_kind"], "")
            outcome = last.get("outcome") or ""
            mood = ("; they declined then" if _has_words(outcome, ("declined", "not interested", "no thanks"))
                    else "; it went well" if _has_words(outcome, ("good", "interested", "positive", "agreed", "wants", "promised"))
                    else "")
            lead = "Last heard back" if last["contact_kind"] in WRITTEN else "Last spoke"
            points.append(f"{lead} {how} on {short_date(last['date'])}{mood}.")
    # 2. A recent first gift, else the giving pattern.
    first = s.get("firstCashDate")
    if first and 0 <= days_between(first, as_of) <= NEW_GIFT_DAYS:
        points.append(f"First gift: {dollars(s['firstCashAmount'])} on {short_date(first)}.")
    else:
        pattern = _pattern(gifts, s.get("usualMonth"), as_of)
        if pattern:
            points.append(pattern)
        elif len(gifts) >= 2:
            points.append(f"Has given {len(gifts)} times since {gifts[0]['gift_date'][:4]}, {dollars(sum(g['amount'] for g in gifts))} in all.")
        elif len(gifts) == 1:
            points.append(f"Gave once: {dollars(gifts[0]['amount'])} on {short_date(gifts[0]['gift_date'])}.")
    # 3. Their connection to the food bank.
    toured = any(c["contact_kind"] == "tour" and days_between(c["date"], as_of) <= 365 for c in contacts)
    hours = d.get("volunteer_hours_last_12_mo") or 0
    events = d.get("events_attended") or []
    if toured:
        points.append("Toured the warehouse in the last year.")
    elif hours > 0:
        points.append(f"Volunteered {hours:g} hour{'s' if hours != 1 else ''} in the last 12 months.")
    elif events:
        points.append(f"Came to {events[0]}." if len(events) == 1 else f"Came to {len(events)} events, including {events[-1]}.")
    # 4. How they give.
    if d.get("monthly_status") == "Active" and d.get("monthly_amount"):
        points.append(f"Gives {dollars(d['monthly_amount'])} a month.")
    elif s.get("capacityMethods"):
        points.append(f"Has given through {', '.join(s['capacityMethods'])}.")
    elif len(gifts) >= 2:
        methods = [g.get("method") for g in gifts]
        common = max(set(methods), key=methods.count)
        if common in HOW_THEY_GIVE and methods.count(common) * 2 > len(methods):
            points.append(f"Usually gives {HOW_THEY_GIVE[common]}.")
    return points[:3]
