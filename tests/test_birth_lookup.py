import pytest

from services.search import core
from services.search.query import birth_lookup_subject


@pytest.mark.parametrize("question,subject,title", [
    ("what is the date of birth of Kanye West?", "Kanye West", "Kanye West biography"),
    ("what is the date of birth of travis scott?", "travis scott", "Travis Scott"),
    ("Shahrukh khan Age?", "Shahrukh khan", "Shah Rukh Khan biography"),
])
def test_birth_search_retries_unrelated_results(monkeypatch, question, subject, title):
    calls = []
    calendar = dict(title="Date calculator", url="https://example.org/calendar", snippet="Today's date")
    bio = dict(title=title, url="https://example.org/bio", snippet="Born on a documented date")

    def provider(name, query, count, time_filter):
        calls.append(query)
        return [calendar] if len(calls) == 1 else [calendar, bio]

    monkeypatch.setattr(core, "_get_search_settings", lambda: {"search_provider": "searxng"})
    monkeypatch.setattr(core, "_call_provider", provider)
    monkeypatch.setattr(core, "fetch_webpage_content", lambda *a, **kw: {"success": False})
    context, sources = core.comprehensive_web_search(question, return_sources=True)
    assert calls == [f"{subject} born birthday", f'"{subject}" biography']
    assert sources == [{"title": title, "url": bio["url"]}]
    assert "Date calculator" not in context
    assert bio["snippet"] in context


@pytest.mark.parametrize("question", ["what is the date today?", "how old is he?", "age of the universe"])
def test_other_searches_are_unchanged(question):
    assert birth_lookup_subject(question) is None


def test_structured_lookup_uses_born_row_and_local_birthday(monkeypatch):
    from datetime import datetime
    from services.search import biography

    monkeypatch.setattr(core, "_get_search_settings", lambda: {"search_provider": "searxng"})
    monkeypatch.setattr(core, "_get_result_count", lambda: 5)
    monkeypatch.setattr(core, "_call_provider", lambda *a: pytest.fail("Should use the matching article"))
    def fetch(url, **kwargs):
        assert url == "https://en.wikipedia.org/wiki/Example_Person"
        return {"title": "Example Person - Wikipedia", "success": True,
                "content": "Main menu Navigation", "tables": [[["Born", "( 1990-12-27 ) 27 December 1990"]]]}
    monkeypatch.setattr(core, "fetch_webpage_content", fetch)
    question = "what is the age of example person?"
    for day, expected in [(26, 35), (27, 36), (28, 36)]:
        monkeypatch.setattr(biography, "now_user_local", lambda: datetime(2026, 12, day))
        context, sources = core.comprehensive_web_search(question, return_sources=True)
        assert "1990-12-27" in context
        answer = biography.birth_answer(question, sources[0])
        assert f"{expected} years old" in answer
        assert "27 December 1990" in answer
        assert sources[0]["url"] in answer


@pytest.mark.parametrize("title,value", [
    ("Another Person", "1990-12-27"), ("Example Person", "unknown"),
    ("Example Person", "1990-02-30"), ("Example Person", "2999-01-01"),
])
def test_unusable_biography_returns_no_answer(title, value):
    from services.search.biography import lookup_birth

    page = {"title": title, "success": True, "tables": [[["Born", value]]]}
    assert lookup_birth("Example Person", lambda *a, **kw: page) is None


def test_disabled_provider_never_calls_wikipedia(monkeypatch):
    monkeypatch.setattr(core, "_get_search_settings", lambda: {"search_provider": "disabled"})
    monkeypatch.setattr(core, "_get_result_count", lambda: 5)
    monkeypatch.setattr(core, "fetch_webpage_content", lambda *a, **k: pytest.fail("Unexpected fetch"))
    assert not core.comprehensive_web_search("When was Example Person born?", return_sources=True)[1]
