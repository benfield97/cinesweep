"""Read public film metadata in one short-lived Camoufox session per sweep."""
import json
import re
import sys
import time
from contextlib import redirect_stdout

from camoucat.sync_api import Camoucat
from playwright.sync_api import Error, TimeoutError as BrowserTimeout

FILM = re.compile(r"https://letterboxd\.com/film/[\w-]+/?")


def read_film(page, url):
    if not (FILM.fullmatch(url) or re.fullmatch(r"https://letterboxd\.com/tmdb/\d+/", url)):
        raise ValueError("Invalid film link")
    response = page.goto(url, wait_until="domcontentloaded", timeout=30000)
    if response.status == 404:
        return None
    if response.status != 200:
        raise ValueError(f"Letterboxd {response.status}")
    # The page can finish navigating before the film details appear.
    metadata = page.locator('script[type="application/ld+json"]')
    missing = page.get_by_text(re.compile(r"^Film not (found|imported)$"))
    metadata.or_(missing).first.wait_for(state="attached", timeout=12000)
    if not FILM.fullmatch(page.url) and missing.count():
        return None
    if not FILM.fullmatch(page.url):
        raise ValueError("Expected a film page")
    return page.evaluate("""() => ({
        url: location.href,
        ld: document.querySelector('script[type="application/ld+json"]')?.textContent,
        tagline: document.querySelector('h4.tagline')?.textContent.trim(),
        synopsis: document.querySelector('.truncate p')?.textContent.trim(),
        trailer: document.querySelector('a[href*="youtube-nocookie.com/embed"], a[href*="youtube.com/embed"], a[data-track-action="Trailer"]')?.getAttribute('href')
    })""")


def read_with_retries(page, url):
    for delay in (5, 15, 45):
        try:
            return read_film(page, url)
        except BrowserTimeout:
            time.sleep(delay)
    return read_film(page, url)


def sweep():
    jobs = json.load(sys.stdin)
    with Camoucat(headless=True) as browser:
        page = browser.new_page()
        failures = 0
        for key, url in jobs:
            try:
                film = read_with_retries(page, url)
                if film and not film.get("ld"):
                    raise ValueError("Missing film metadata")
                result = {"film": film}
                failures = 0
            except (Error, ValueError) as error:
                result = {"error": str(error).splitlines()[0]}
                failures += 1
            print(json.dumps([key, result]), file=sys.__stdout__, flush=True)
            if failures >= 3 or result.get("error") in ("Letterboxd 403", "Letterboxd 429"):
                break
            time.sleep(1)


if __name__ == "__main__":
    with redirect_stdout(sys.stderr):
        sweep()
