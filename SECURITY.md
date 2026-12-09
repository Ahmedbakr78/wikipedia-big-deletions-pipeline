<!-- احمد ابوبكر حنفى عبدالخالق -->
# Security

This is a local data-engineering project, but two things matter:

## Reporting

Open a private report through GitHub ("Report a vulnerability") on
`Ahmedbakr78/wikipedia-big-deletions-pipeline` or email the maintainer.

## Notes

- The NiFi flow only performs outbound GET requests to the public Wikipedia
  API and publishes to a local Kafka broker. It opens no inbound service.
- The Spark job reads a local Kafka topic and prints aggregates; it never
  writes editor handles anywhere.
- The website is fully static: no server, no cookies, no network requests, no
  third-party scripts. Settings live in `localStorage` of your own browser.
- Never commit broker credentials, keystores or real API responses containing
  identifiers -- `data/fallback_recentchanges.json` is anonymised on purpose.
