# Personal Expense Tracker website

## Run on your computer
1. Install Node.js 18 or newer.
2. In this folder run: npm install
3. Set the admin login, then start:
   - Mac/Linux: ADMIN_USERNAME=admin ADMIN_PASSWORD='choose-a-long-password' npm start
   - Windows (PowerShell): $env:ADMIN_USERNAME="admin"; $env:ADMIN_PASSWORD="choose-a-long-password"; npm start
4. Open http://localhost:3000
   Admin panel: http://localhost:3000/admin.html (log in on the homepage first)

## Publish online
Use a host that runs Node.js (for example Render or Railway):
- Build command: npm install
- Start command: npm start
- Environment variables: ADMIN_USERNAME, ADMIN_PASSWORD (8+ characters)
- Add a persistent disk and set DATA_DIR to its path, or accounts and purchases are erased on each restart.
- Use the https:// address the host gives you.

Static hosts (GitHub Pages, Netlify drop) cannot run login and the admin, because passwords need a server.
