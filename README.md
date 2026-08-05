# Game Dev Studio

SO MANY ISSUES. FIRST THE PROP/TERRAIN NOT WORKING, I NEED TO REWORK ENTIRE THE OBJECTS HAVING TERRAIN AND PROPS SEPARATE THING AND WORK DIFERENT, WHEN I IMPORT A CUSTOM MODEL THE MATERIALS/TEXTURE ARE ALL WEIRD. THE TOP BAR STILL DONT FEEL LIKE A STANDART APP LIKE PHOTSHOP OR BLENDER , I RIGHT NOW MADE MY MIND THAT THIS APP SHOULD BE A BROWSER GAME ENGINE. I SHOULD SPLIT SCRIPTS INSTO VARIOUS ONES TO KEEP THINGS EASY TO EDIT AND MANAGE.

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/d6dbc054-38f1-49df-b105-593baa5eab05).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

## PowerShell Localhost Server

Use the provided PowerShell scripts to manage the dev server:

```powershell
.\localhost-server.ps1 start    # Start the server on localhost:8080 and open browser
.\localhost-server.ps1 stop     # Stop the running server
.\localhost-server.ps1 restart  # Stop and restart the server
.\localhost-server.ps1          # Same as start (default action)
```

Or use the legacy scripts:

```powershell
.\start-server.ps1  # Start the dev server in the background
.\stop-server.ps1   # Stop the background server
```
