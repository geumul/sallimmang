# sallimmang

살림망, the keepnet you hang off the boat so the catch stays alive. 살림 is also housekeeping.

A home for structured data that you run yourself. Describe a kind of thing in the browser, fill it in, read and
write it from any app with a token. One process, one file on disk. To leave, stop it and
copy the file.

**Nothing to run yet.** The first slice is being built, see the [issues](https://github.com/geumul/sallimmang/issues).

## API

Every request needs a token, sent as `Authorization: Bearer <token>`. A read token can only read. (Making one in the
admin is still [to be built](https://github.com/geumul/sallimmang/issues/7).)

```
GET    /api/types
GET    /api/types/:type/entries                 50 at a time, ?limit= up to 200, then ?cursor=<next>
POST   /api/types/:type/entries                 { "data": { … } }
GET    /api/types/:type/entries/:id
PATCH  /api/types/:type/entries/:id             { "version": 3, "data": { only what changes } }
DELETE /api/types/:type/entries/:id?version=3
```

The API lists entries newest **created** first and the admin newest **saved** first, so that an edit can't make a script
that is paging skip an entry.

A refusal is `{ "error": { "message", "fields": [{ "key", "message" }] } }`.

Built by [geumul](https://github.com/geumul/byeori).
