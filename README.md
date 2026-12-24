# sallimmang

살림망, the keepnet you hang off the boat so the catch stays alive. 살림 is also housekeeping.

A home for structured data that you run yourself. Describe a kind of thing in the browser, fill it in, read and
write it from any app with a token. One process, one file on disk. To leave, take a
copy of the file.

For when you set it up and somebody else fills it in. They get their own login and can't change the setup, and what
they delete or save over can be got back.

![The admin as an editor has it. On the Writing page, buttons for a new writer, article or event, what isn't published yet and what you saved last. Beside it, one article open for changing, with its headline, its story under formatting buttons, and a photo of a fishing boat.](docs/admin.png)

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/geumul/sallimmang)
Opens sallimmang with a small magazine in it, in a codespace on your own GitHub account. Give it a minute or two, it
opens in a new tab by itself. Leave Name empty and use the password `demo-sallimmang`.

## Quickstart

From nothing to your own recipe on your own page.

**1. Get Node 24 or newer.** Node is the free program that sallimmang runs on. To see if you have it, open a terminal (on
Windows, PowerShell), type `node --version` and press Enter. If the number is below 24, or you're told there's
no such command, install it from [nodejs.org](https://nodejs.org), then open a new terminal.

**2. Get sallimmang.** Type these one by one. It lands in a new folder called `sallimmang`, inside the one your terminal
is in.

Mac and Linux:

```
curl -LO https://github.com/geumul/sallimmang/releases/latest/download/sallimmang.tar.gz
tar -xf sallimmang.tar.gz
cd sallimmang
npm install
```

Windows, in PowerShell:

```
curl.exe -LO https://github.com/geumul/sallimmang/releases/latest/download/sallimmang.tar.gz
tar -xf sallimmang.tar.gz
cd sallimmang
npm install
```

If PowerShell says running scripts is disabled, type `npm.cmd` instead of `npm`, here and in the next step.

**3. Start it,** with a password you pick. It's the one for the admin.

Mac and Linux:

```
SALLIMMANG_PASSWORD=pick-one npm start
```

Windows, in PowerShell:

```
$env:SALLIMMANG_PASSWORD='pick-one'; npm start
```

It's up when it says `Server listening at http://127.0.0.1:3000`. Leave it running. If it stops instead, the last lines say
what to change. Same place if a page ever says something went wrong on the server: the last lines there say what it was.

**4. Make a type.** Open <http://127.0.0.1:3000/admin>, log in, go to **Setup**, and choose **Make a type**. Name it `Recipe` and give it
these fields. Leave the Key lines closed.

| Label | Kind | Required |
| --- | --- | --- |
| Title | Text | yes |
| Cook time | Number | |
| Method | Long text | |

Press **Make type**. Each field now has a key: `title`, `cook_time`, `method`. Scripts use the keys, people see the labels.
To see a key later, as you will for a type of your own, go to **Setup**, choose **Recipe** (or whatever yours is
called) and open the field.

**5. Add a recipe.** On the page you're on, choose **Entries of this type**, then **Add an entry**. Fill in the title and
the cook time, in minutes, just the number. Press **Add entry**.

**6. Make a token.** Go to **Setup**, then **Tokens**, name it `my script`, keep **Read**, tick **Recipe**, press **Make token**. Copy it
now, it's shown once.

**7. Read it.** In a second terminal, in any folder, save this as `recipes.mjs` with your token pasted in:

```js
const response = await fetch('http://127.0.0.1:3000/api/types/recipe/entries', {
  headers: { authorization: 'Bearer PASTE-YOUR-TOKEN-HERE' },
});
const body = await response.json();
if (!response.ok) throw new Error(body.error.message);

for (const { data } of body.entries) {
  console.log(`${data.title}, ${data.cook_time} minutes`);
}
```

```
node recipes.mjs
```

That's your recipe.

**8. Put it on a page.** Save this as `recipes.html`, with the same token pasted in, and double-click it:

```html
<!doctype html>
<meta charset="utf-8">
<title>Recipes</title>
<h1>Recipes</h1>
<ul></ul>
<script type="module">
  const sallimmang = 'http://127.0.0.1:3000';
  const token = 'PASTE-YOUR-TOKEN-HERE';

  const response = await fetch(`${sallimmang}/api/types/recipe/entries`, {
    headers: { authorization: `Bearer ${token}` },
  }).catch((error) => {
    document.body.append("Can't reach sallimmang. Is it still running?");
    throw error;
  });
  const body = await response.json();
  if (!response.ok) document.body.append(body.error.message);

  for (const { data } of body.entries ?? []) {
    const item = document.createElement('li');
    item.textContent = data.title;
    if (data.cook_time !== null) item.textContent += `, ${data.cook_time} minutes`;
    // Shows a picture if you give Recipe a field called Photo, of kind Picture.
    if (data.photo) {
      const picture = new Image(240);
      picture.src = sallimmang + data.photo.url;
      picture.alt = data.photo.description ?? '';
      item.append(document.createElement('br'), picture);
    }
    document.querySelector('ul').append(item);
  }
</script>
```

Anybody who gets that file gets the token too. Read [From a web page](docs/api.md#from-a-web-page) before you put it anywhere.

## API

To add a recipe from a script, make a second token with **Read and write** and Recipe ticked. Save this as
`add.mjs` with that token pasted in, and run `node add.mjs`:

```js
const response = await fetch('http://127.0.0.1:3000/api/types/recipe/entries', {
  method: 'POST',
  headers: { authorization: 'Bearer PASTE-YOUR-TOKEN-HERE', 'content-type': 'application/json' },
  body: JSON.stringify({ data: { title: 'Seaweed soup', cook_time: 40 } }),
});
const body = await response.json();
if (!response.ok) throw new Error(body.error.message);
console.log(`Added ${body.data.title}`);
```

The rest is in [the API](docs/api.md): changing and deleting, asking for only some entries, formatted text and pictures.

## More

- [The API](docs/api.md), and using it from a web page
- [A preview page](docs/preview.md): see what's saved and not published on your own site
- [Put it on a server](docs/server.md), with https, so other people can reach it, and the settings
- [Using the admin](docs/using.md): logins for other people, pasting from a spreadsheet, finding and getting back entries,
  copying types to another sallimmang
- [Your data is one file](docs/data.md): copies, and how to update

Built by [geumul](https://github.com/geumul/byeori).

## License

[MIT](LICENSE).
