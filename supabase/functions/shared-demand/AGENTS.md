# shared-demand

- Public demand links are served only by this function (and `shared-attachment-url`), which validate the token with the service role; never add an RLS policy keyed on `is_demand_shared` — it exposes every demand that has an active link to anyone, signed in or not, without the token.
