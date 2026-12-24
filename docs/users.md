# Users and access

## First admin

```bash
corpus user add you@example.org --admin
```

(`corpus` is `docker compose run --rm app corpus` with Docker and `npm run corpus --` in a checkout; see [deploy.md](deploy.md).) This prints a link. Open it to choose a password or connect a GitHub, Google or single sign-on account. Set `AUTH_URL` to your site's address first so that links are complete. Admins get **Manage users** in the side menu, where they invite others the same way. The app sends no email: you pass each link on yourself.

![The Users page: an invite form, and a list of people with how they sign in, their daily limit and role](images/users.png)

Run the command on the server, on the same site folder as the app; it prints which file it used. It is also the way back in if you lose access: `user link <email>` makes a new link, and `user list`, `admin`, `member`, `disable` and `enable` do what the page does.

## Who can use the site

Set in `corpus.yaml`:

```yaml
access:
  read: signin        # or public: anyone can search and read pages
  signup: invite      # or domain, or open
  domains: []         # for signup: domain, e.g. [example.edu]
  limits: { user_per_day: 40, site_per_day: 500 }
```

- The **agent always needs sign-in**, also with `read: public`, because each question costs you money. Public search has no limit on requests; put one in your reverse proxy if you need it.
- `signup` decides who may join **without an invite** using GitHub, Google or single sign-on: nobody, people with a verified address at `domains`, or anyone who can sign in there.
- Addresses in `AUTH_ALLOWED_EMAILS` can also join. If such a rule stops covering someone, they are refused the next time they sign in. To remove someone at once, disable them.
- Limits count questions over the last 24 hours. `AGENT_DAILY_LIMIT` overrides `user_per_day`, and a personal limit set by an admin overrides both (0 turns the agent off for that person). `site_per_day` always applies. They limit the number of questions, not cost: also set a spending limit with your AI provider.

## Ways to sign in

| Method | Settings | Notes |
|---|---|---|
| Email and password | On by default; `AUTH_LOCAL=0` turns it off | Only for people an admin invited |
| GitHub, Google | `AUTH_GITHUB_ID`/`_SECRET`, `AUTH_GOOGLE_ID`/`_SECRET` | Callback URL: `<site>/api/auth/callback/github` or `/google` |
| Single sign-on (OpenID Connect) | `AUTH_OIDC_ISSUER`, `_ID`, `_SECRET`, `_NAME` | Keycloak, Okta, Entra ID and others. Callback URL: `<site>/api/auth/callback/oidc` |
| Shared password | `AUTH_PASSWORD` | Everyone is one user with one chat history, and can't be an admin. For private demos |

An account can have several of these. They join when the provider confirms the same email address as verified, or when someone opens their invite link and connects a provider.

**Entra ID** and some others never say whether an address is verified, so people can only join through invite links or `signup: open`. `AUTH_OIDC_TRUST_EMAIL=1` makes the app believe every address from the provider. Use it only with your own organisation's tenant, where users can't set their own address: otherwise someone could enter another person's address and get their account.

## What admins can and can't see

Admins see names, addresses, last sign-in and the number of questions. The app never shows them other people's conversations. Two limits to that promise, which you may want to tell your users:

- Anyone with access to the server can read `app.db`, where conversations are stored unencrypted.
- Whoever holds an invite or reset link can use it, including the admin who made it. Reset links exist only for accounts with a password, and using one ends the person's sessions and makes their old password stop working.

## Security notes

- Passwords are stored as scrypt hashes, and links as hashes. Links work once, for 7 days.
- Sign-in allows 10 tries per account and address in 15 minutes, and 50 per account. The address comes from the last entry of `X-Forwarded-For`, so run the app behind a reverse proxy that sets it.
- Disabling someone, changing their role or resetting their password takes effect on their next request. An answer already being written is finished.
- Back up `app.db`: it holds the accounts and conversations.
