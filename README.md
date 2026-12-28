# Budgetkompis

Budgetkompis är en mobilvänlig hushållsbudget för en eller två personer. Du kan börja på egen hand och bjuda in en andra person senare. Belopp lagras i öre. Appen registrerar betalningar och Swish-ID:n i budgeten. Den utför inga banköverföringar.

## Funktioner

- Registrering, inloggning, utloggning och skyddade app-sidor
- Ett hushåll per person och högst två medlemmar per hushåll
- Inbjudningskod och länk som gäller i sju dagar
- Lönepuls med utgifter, dagligt riktbelopp och veckosummor
- Budget per månad med låsning, anteckningar och historikfält
- Individuella inkomster och ingående saldon
- Sökning, filtrering, delbetalningar och gemensam markering med Swish-ID
- Återkommande utgifter som kan kopieras till nästa månad
- Hushålls- och personsummeringar
- Oförklarad förbrukning mellan månader
- Årsbudget med engångs- eller årliga sparmål och automatiska månadsposter
- Jämförelse mellan lån och direktbetalning
- Aktiva annuitetslån och lån med rak amortering, inklusive avgifter och restskuld
- Automatiska lånebetalningar, ränteändringar och extra amortering
- Registrering av befintliga lån från aktuell restskuld
- Delad Playground för isolerade testbudgetar som kan kopieras till en ny riktig månad
- JSON-export och JSON-import

Gemensamma utgifter delas normalt lika. När en annan fördelning finns används den i personliga summeringar, betalningar, kopior och Swish-historik. Den första personens del avrundas nedåt till hela ören. Den andra får resten. Hushållets summering och de individuella beloppen jämför samma månaders saldon.

Automatiskt årssparande räknas om mot det kvarvarande målet och visas som en
planerad utgift i öppna månader. Du kan justera eller hoppa över en enskild
månad. Då fördelas det återstående beloppet på de andra sparmånaderna.
Omräkningen lämnar låsta månader och helt eller delvis betalda poster orörda.

Lånejämförelsen visar lånets faktiska betalningar före eventuellt ränteavdrag.
Ett aktiverat lån skapar planerade utgifter i de budgetmånader som finns och
fortsätter automatiskt när nya månader skapas. Ränteändringar gäller från vald
månad och räknar endast om framtida obetalda poster. En extra amortering kortar
som standard löptiden när den markeras betald.

Långsiktiga mål kan använda en flexibel målplan. Tillfälliga månadsbelopp anges
med start- och slutmånad. Därefter räknas den automatiska takten om så att
målbeloppet fortfarande nås vid milstolpen. Ett öppet steg som börjar efter
milstolpen kan fortsätta sparandet utan slutdatum.

Playground-scenarier är fristående ögonblicksbilder. Betalstatus och Swish-data
kopieras inte. Automatiska lån- och årssparandeposter kan ändras eller tas bort i
testet, men när ett scenario görs till en ny riktig månad genereras de på nytt
från de aktuella planerna.

## Stack

- `next`
- `react`
- `typescript`
- `tailwindcss`
- `prisma`
- `postgresql`
- `next-auth` / Auth.js med credentials-provider
- `zod`
- `vitest`

## Köra lokalt

Använd Node.js 22.13+ eller 24 och en egen lokal PostgreSQL-databas. Skapa en `.env` utifrån `.env.example` så att både Prisma CLI och Next.js får rätt värden. Kontrollera även eventuella åsidosättningar i skalet och `.env.local`. Använd ett eget lösenord i databasadressen och generera en lång slumpmässig `AUTH_SECRET`.

```env
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/budgetkompis?schema=public"
AUTH_SECRET="ersatt-med-en-egen-slumpmassig-hemlighet"
APP_URL="http://localhost:3000"
```

Installera låsta beroenden, generera klienten och skapa tabeller i den nya lokala databasen.

```bash
npm ci
npm run prisma:generate
npm run prisma:push
npm run dev
```

Öppna [appen lokalt](http://localhost:3000). För demodata, kör `npm run prisma:seed` innan du registrerar dig. Kommandot fungerar endast mot en lokal utvecklingsdatabas och hoppar över den om användare eller hushåll redan finns.

| Demokonto | Lösenord |
| --- | --- |
| `linus@example.com` | `demo12345` |
| `alex@example.com` | `demo12345` |

## Säkerhetskopior

Under **Hushåll** kan du exportera en privat JSON-fil. Den innehåller ekonomiska uppgifter, e-postadresser och Swish-ID:n. Spara filen på en skyddad plats. Importen tar en fil eller inklistrad text, högst 4 000 000 byte. Större exporter kan inte återställas via formuläret.

Gör en aktuell export före återställning. Importen ersätter månaderna i filen, även låsta månader. Om årsbudget, lån, jämförelser, löpande utgifter eller testbudgetar ingår ersätts motsvarande samling i hushållet. Kontrollera personordningen före bekräftelse. Importen avbryts om skyddade kopplingar i utelämnade månader skulle försvinna. Äldre säkerhetskopior kan sakna uppgifter som aldrig sparades i dem.

## Test

Kör enhetstester, statiska kontroller och ett produktionsbygge med lokala miljövariabler.

```bash
npm test
npm run lint
npm run typecheck
npm run build
```

För integrationstester behövs en separat lokal PostgreSQL-databas med namn som slutar på `_test`. Använd en tom testdatabas och ett eget skal för följande exempel i PowerShell. Kontrollera att anslutningen går till testdatabasen innan du skapar tabellerna.

```powershell
$env:BUDGETKOMPIS_TEST_DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:5432/budgetkompis_test?schema=public"
$env:DATABASE_URL = $env:BUDGETKOMPIS_TEST_DATABASE_URL
npm run prisma:push
npm run test:db
npm run build
npm run test:browser
```

Testerna kräver uttryckligen `BUDGETKOMPIS_TEST_DATABASE_URL` och skapar egna hushåll med slumpmässiga testkonton. Databastesterna omfattar samtidiga uppdateringar, åtkomstkontroll, beräkningar och återställning. Vissa fall framkallar avsiktligt transaktionskonflikter för att kontrollera att programmet försöker igen.

Webbläsartesterna startar en separat lokal server med en tillfällig port och egen inloggningsnyckel. De använder installerade Chrome via Playwright. Ange `BUDGETKOMPIS_TEST_CHROME` med sökväg till Chrome eller Chromium om webbläsaren finns på en annan plats. Testerna kör separata dator- och mobilflöden med två personer.

Se [PLANS.md](PLANS.md) och [PROGRESS.md](PROGRESS.md) för prioriteringar, lokala prestandamätningar och verifiering.

## Struktur

- `src/app` - routes och sidlayout
- `src/components` - UI-komponenter
- `src/lib` - delade helpers, validering och beräkningar
- `src/server/actions` - server actions
- `src/server/services` - access control och domänlogik
- `prisma` - schema och seed

## Vercel

Appen är byggd för att kunna deployas på Vercel. Sätt samma miljövariabler i Vercel-projektet och använd en PostgreSQL-databas, till exempel Neon eller Supabase/Postgres.
