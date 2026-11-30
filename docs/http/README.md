# HTTP examples

Example requests for the Ticket Desk API, runnable against `npm run dev`.

- Format: [VS Code REST Client](https://marketplace.visualstudio.com/items?itemName=humao.rest-client)
  (`.http` files). Named requests (`# @name x`) feed ids into later requests via
  `{{x.response.body.$.id}}`.
- Cookies: REST Client remembers the session cookie from `auth.http` → "Log in" for every later
  request. Run that first.
- Order: `auth.http` → `projects.http` → `tickets.http` → `labels.http` → `board.http`.

Set `@email` / `@password` in `auth.http` to the owner you created with
`npm run db:seed -- --email … --name … --password … --demo`.
All files share `@baseUrl = http://localhost:3000`.
