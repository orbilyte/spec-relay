<p align="center">
  <img src="docs/assets/relay.svg" alt="Spec Relay: Ein starkes Modell plant, eine frische Sitzung prüft den Plan, du gibst einmal frei, ein schnelles Modell baut, ein starkes Modell prüft Tests und Diff. Funde gehen zurück an den Bau, höchstens zwei Prüfungen. Am Ende steht ein Pull Request, den du mergst." width="100%">
</p>

# Spec Relay

**Ein Agent-Skill, der ein Feature auf mehrere Modelle aufteilt: Ein starkes plant, ein schnelles baut, ein starkes prüft. Du gibst einmal frei und bekommst einen Pull Request. Ohne Beleg gilt nichts als fertig.**

Läuft in Claude Code, Codex, OpenCode und Orca. Dies ist die Kurzfassung, alles Weitere steht in der [englischen README](README.md).

> [!NOTE]
> **Frühe Version.** Kommandozeile, Prüfschritte und Modellauswahl sind offline mit simulierten Modellen getestet. Ein ganzer Ablauf mit drei echten Modellen ist noch nicht erprobt.

## Ablauf

1. **Fragen:** Der Agent klärt Umfang, Verhalten und Ausnahmen mit dir.
2. **Planen:** Das starke Modell schreibt Spec, Plan und Aufgaben. Weiter geht es erst, wenn kein Blocker offen ist.
3. **Gegenlesen:** Eine frische Sitzung mit Claude Sonnet 5.6, die den Chat nicht kennt und nur lesen darf, sucht Lücken in Plan und Aufgaben. Ohne diese Prüfung ist keine Freigabe möglich. Große oder riskante Specs liest sie zusätzlich, bevor der Plan entsteht. Klare Lücken werden behoben, offene Fragen gehen an dich. Fällt die Wiederholung auch durch, entscheidest du.
4. **Freigeben:** Du bekommst eine kurze Übersicht und gibst Spec und Plan zusammen frei, einmal. Danach arbeitet der Agent ohne Rückfragen. Er meldet sich nur bei einer offenen Produktentscheidung, fehlendem Zugang, einer Abhängigkeit von außen oder nach zwei nicht bestandenen Prüfungen.
5. **Bauen:** Das schnelle Modell setzt um und hält Tests, Befehle und Änderungen als Beleg fest.
6. **Prüfen:** Das starke Modell liest den tatsächlichen Diff. Funde gehen zurück. Fällt auch die zweite Prüfung durch, hält der Ablauf an. Du bekommst die Funde und entscheidest, wie es weitergeht.
7. **Pull Request:** Der Agent öffnet ihn und hält den Link fest. Gemergt wird nie automatisch, das machst du. Gibt es kein Remote, muss er den Grund dafür festhalten.
8. **Abschließen:** Erst wenn alle Aufgaben, Belege, Prüfung, Bericht und Pull Request vorliegen, ist das Feature fertig.

Deine Freigabe gilt genau für den Stand, den du gesehen hast. Ändern sich Spec, Plan oder Aufgaben danach, geht es erst nach neuer Prüfung und Freigabe weiter. Aufgaben abhaken ist erlaubt.

Der Stand liegt in `specs/<feature>/state.json`. Eine neue Sitzung macht dort weiter.

## Schnellstart

Du brauchst [Node.js](https://nodejs.org) ab 20.6, [uv](https://docs.astral.sh/uv/) und Claude Code.

```sh
uv tool install specify-cli --from git+https://github.com/github/spec-kit.git@v1.5.0
git clone https://github.com/orbilyte/spec-relay.git ~/spec-relay
relay() { node ~/spec-relay/skills/spec-relay/scripts/relay.mjs "$@"; }
```

Das Kürzel `relay` gilt nur in diesem Terminal. Trage die Zeile in `~/.zshrc` oder `~/.bashrc` ein, um es zu behalten.

Dann im Projektordner. Sichere deinen Stand vorher mit einem Commit, denn es kommen Dateien dazu.

```sh
relay speckit-init --harnesses claude
relay setup --preset claude --scope project
relay install --harness claude
```

Starte Claude Code im Projekt:

```text
/spec-relay Füge der Rechnungsliste einen CSV-Export hinzu
```

## Gut zu wissen

- **Andere Modelle:** Es gibt Vorlagen für Claude, Codex und OpenRouter. Verschiedene Werkzeuge mischen geht nur in Orca.
- **Lokales Modell:** `qwen4-local` ist eine Vorlage. Trage dein eigenes Modell ein, siehe [Build with a local model](README.md#build-with-a-local-model).
- **Grenzen:** Geprüft wird, was eingetragen ist, nicht ob es stimmt. Lies den Diff, bevor du mergst.
- **Sicherheit:** Spec Relay speichert keine Schlüssel. Nach der Freigabe arbeitet der Agent selbstständig, mit den Rechten deines Werkzeugs. Er schiebt auch den Branch hoch und öffnet den Pull Request. Schütze deinen Hauptbranch.
- **Entfernen:** siehe [Remove](README.md#remove).

[MIT](LICENSE) © 2026 orbilyte
