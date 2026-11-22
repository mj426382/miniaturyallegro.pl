# 28 – Zamknięcie serwisu (dostęp tylko dla właściciela)

| Pole | Wartość |
|---|---|
| Status | Accepted |
| Właściciel | Mateusz Janduła |
| Data | 2026-11-22 |
| Powiązane | spec 03 (logowanie, rejestracja, reset hasła), spec 10 (landing, demo), spec 13 (adres kanoniczny), spec 23 (bot bloga), spec 26 (IndexNow) |

## 1. Problem i cel

Właściciel zamknął AllGrafika.pl 2026-11-22. Landing jest zdjęty (`landing-page/vercel.json` serwuje
`landing-page/takedown` – strona główna i każdy adres z kodem 404 pokazują „Strona została usunięta.” z noindex),
bot bloga i IndexNow działają tylko ręcznie. Aplikacja zostaje dostępna wyłącznie dla właściciela.
Przed zamknięciem sprawdzono: brak abonamentów, kredyty kupione mają tylko konta testowe właściciela.

## 2. Zakres

- W zakresie: lista dostępu w API – rejestracja, logowanie hasłem i przez Google, każde zapytanie z sesją,
  reset hasła i demo bez konta.
- Poza zakresem: usuwanie danych kont (zostają w bazie), płatności (brak abonamentów; webhook Stripe działa dalej).

## 3. Decyzje

1. Lista dostępu `ACCESS_ALLOWLIST` (adresy po przecinku, porównywane po adresie kanonicznym, spec 13).
   **Brak zmiennej = tylko `janmat.jdg@gmail.com`** – brak konfiguracji nigdy nie otwiera serwisu. `*` otwiera
   serwis dla wszystkich (testy, ewentualne ponowne otwarcie).
2. Komunikat: „Serwis AllGrafika.pl został zamknięty. Logowanie i rejestracja nie są już możliwe.”
3. Logowanie hasłem sprawdza listę przed hasłem – ta sama odpowiedź dla istniejących i nieistniejących adresów.

## 4. Kryteria akceptacji

- **AC-CLS-001** – Given lista dostępu z adresem właściciela, When rejestracja, logowanie hasłem albo przez Google adresem spoza listy, Then 403 z komunikatem o zamknięciu, bez utworzenia ani połączenia konta i bez sesji; When właściciel (także inną wielkością liter lub aliasem Gmail) loguje się hasłem albo przez Google, Then logowanie działa.
- **AC-CLS-002** – Given sesje wydane przed zamknięciem (cookie i nagłówek Bearer), When konto spoza listy wywoła dowolny endpoint wymagający logowania, Then 401 z komunikatem o zamknięciu; sesja właściciela działa.
- **AC-CLS-003** – Given adres spoza listy, When „Nie pamiętam hasła”, Then odpowiedź jest taka sama jak dla nieznanego adresu i żaden e-mail nie jest wysyłany; dla właściciela e-mail z linkiem jest wysyłany.
- **AC-CLS-004** – Given serwis zamknięty (lista inna niż `*`), When demo bez konta, Then 410 i nic nie jest zapisywane; When lista to `*`, Then demo działa jak dotąd (AC-DEMO-001).
- **AC-CLS-005** – Given zmienna `ACCESS_ALLOWLIST`, When nieustawiona albo pusta, Then dostęp ma tylko `janmat.jdg@gmail.com`; When `*`, Then wszyscy; When lista adresów, Then tylko one, porównane po adresie kanonicznym.

## 5. Plan testów

AC-CLS-005 – test jednostkowy `backend/src/auth/access-allowlist.spec.ts`; AC-CLS-001..004 – test integracyjny
`backend/test/service-closed.e2e-spec.ts`.
