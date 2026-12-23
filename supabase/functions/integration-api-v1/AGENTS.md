# integration-api-v1

- System-to-system reads use platform keys (`platform_api_keys`, created only by system admins via `create_platform_api_key`) — team `api_keys` see a single team, so they cannot list every team.
- The key is verified before routing or parameter parsing, and only the page RPCs (`integration_v1_*_page`, service_role only) choose the returned columns — so no other field can leak.
- Contract lives in `docs/api-integracao-v1.md`; change both together.
