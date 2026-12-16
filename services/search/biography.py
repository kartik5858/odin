"""Read structured birth dates from matching public Wikipedia biographies."""

import json
import logging
import re
from datetime import date
from urllib.parse import quote

from src.user_time import now_user_local
from .query import birth_lookup_subject

logger = logging.getLogger(__name__)


def _key(name):
    return "".join(c for c in name.casefold() if c.isalnum())


def lookup_birth(subject, fetch):
    """Only accept a full ISO date in the subject's own biographical table."""
    slug = "_".join(word[:1].upper() + word[1:] for word in subject.split())
    url = "https://en.wikipedia.org/wiki/" + quote(slug, safe="")
    try:
        page = fetch(url, timeout=6, retry_attempt=0)
        title = page.get("title", "").removesuffix(" - Wikipedia").strip()
        if not page.get("success") or _key(title) != _key(subject):
            return None
        for table in page.get("tables", [])[:3]:
            rows = {r[0]: r[1] for r in table if len(r) == 2}
            match = re.search(r"\b\d{4}-\d{2}-\d{2}\b", rows.get("Born", ""))
            if not match:
                continue
            born = date.fromisoformat(match[0])
            if born > now_user_local().date():
                return None
            return {"url": url, "title": title, "birth_date": born.isoformat(),
                    "deceased": "Died" in rows}
    except Exception:
        logger.warning("Biography lookup unavailable; continuing provider search", exc_info=True)
    return None


def birth_answer(question, source):
    subject = birth_lookup_subject(question)
    if not subject or not source.get("birth_date") or _key(subject) != _key(source["title"]):
        return None
    born = date.fromisoformat(source["birth_date"])
    today = now_user_local().date()
    age = today.year - born.year - ((today.month, today.day) < (born.month, born.day))
    text = f"{subject} was born on **{born.day} {born:%B %Y}**."
    if re.search(r"\b(age|how old)\b", question, re.I):
        if source.get("deceased") or age > 120:
            return None
        text += f" As of {today.day} {today:%B %Y}, that makes them **{age} years old**."
    if re.search(r"\b(links?|urls?|sources?|references?|citations?)\b", question, re.I):
        text += f"\n\n[Source: Wikipedia]({source['url']})"
    return text


async def stream_birth_answer(answer):
    yield "data: " + json.dumps({"delta": answer}) + "\n\n"
    yield 'data: {"type":"metrics","data":{"model":"Wikipedia lookup","tool_calls":0,"agent_rounds":0}}\n\n'
    yield "data: [DONE]\n\n"
