# 🎯 Your Personal Task Manager

<div align="center">
  
[![Free of Cost](https://img.shields.io/badge/Free_of_Cost-100%25-brightgreen?style=for-the-badge)](#)
[![PWA](https://img.shields.io/badge/PWA-Enabled-5A0FC8?style=for-the-badge&logo=pwa&logoColor=white)](https://web.dev/progressive-web-apps)
[![Tracking](https://img.shields.io/badge/Tracking-Zero-000000?style=for-the-badge&logo=ghostery&logoColor=white)](#)
[![Security](https://img.shields.io/badge/Security-Highest-red?style=for-the-badge&logo=securityscorecard&logoColor=white)](#)
<br/>
[![React](https://img.shields.io/badge/React-61dafb?style=for-the-badge&logo=react&logoColor=white)](https://react.dev)
[![Vite](https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vitejs.dev)
[![pnpm](https://img.shields.io/badge/pnpm-F69220?style=for-the-badge&logo=pnpm&logoColor=white)](https://pnpm.io)
[![Tailwind](https://img.shields.io/badge/Tailwind-38bdf8?style=for-the-badge&logo=tailwind-css&logoColor=white)](https://tailwindcss.com)
[![Firebase](https://img.shields.io/badge/Firebase-ffca28?style=for-the-badge&logo=firebase&logoColor=black)](https://firebase.google.com)
<br/>
[![License](https://img.shields.io/badge/License-MIT--Style_with_Attribution-green?style=for-the-badge)](LICENSE)
[![Open Source Repository](https://img.shields.io/badge/Repository-Open_Source-111827?style=for-the-badge)](https://github.com/YashMishra0101/your-personal-task-manager)

</div>

---

## 📸 Visual Preview

<div align="center">

|  <img src="src/assets/1.png" width="400" alt="Dashboard Overview" />  |   <img src="src/assets/2.png" width="400" alt="Security Checks" />    |
| :-------------------------------------------------------------------: | :-------------------------------------------------------------------: |
|   <img src="src/assets/3.png" width="400" alt="Stopwatch Active" />    |  <img src="src/assets/4.png" width="400" alt="Stopwatch History" />   |
|    <img src="src/assets/5.png" width="400" alt="Task Creation" />     |  <img src="src/assets/6.png" width="400" alt="Dark Mode Support" />   |
|     <img src="src/assets/7.png" width="400" alt="Task Details" />     |  <img src="src/assets/8.png" width="400" alt="Deadline Tracking" />   |
|     <img src="src/assets/9.png" width="400" alt="Mobile View" />      |    <img src="src/assets/10.png" width="400" alt="Session Audit" />    |
|    <img src="src/assets/11.png" width="400" alt="PIN Security" />     |  <img src="src/assets/12.png" width="400" alt="Profile Settings" />   |
| <img src="src/assets/13.png" width="400" alt="New Feature Preview" /> | <img src="src/assets/14.png" width="400" alt="Final Task Complete" /> |

</div>

---

## 💎 Why This Project?

A self-hosted personal task manager for one account per deployment. Organize tasks, take notes, and track focus sessions from your browser or an installed web app.

> **Born from personal necessity**, this task manager was built with **privacy and security** in mind. It keeps my tasks and notes private and runs without ads or usage analytics. It's a tool I couldn’t find elsewhere, so I built it to solve my own needs and actively use it every day.

---

## ✨ Feature Deep-Dive

### 🧠 Task Management Features

- **📊 Professional Filtering System**
  - **🗂️ All Tasks (Default)** — Clean, ungrouped grid view for a high-level overview.
  - **📅 By Date** — Smart grouping with relative headers (**Today**, **Yesterday**) and full date labels.
- **⏳ Smart Deadline Prioritization** — Automatically surfaces urgent and upcoming task deadlines at the top of your "By Date" view.
- **🕒 Custom Time Picker** — High-precision time selection implementation with full **12-hour AM/PM** support.
- **✅ Subtasks / Checklist** — Break complex tasks into smaller actionable steps with independent progress tracking.
- **🔄 Drag-and-Drop Reordering** — A high-performance manual reordering system to organize your workspace exactly how you want.
- **🚨 Deadline Tracking** — Dynamic visual indicators and relative countdowns for overdue, urgent, and upcoming tasks.
- **📌 Active Tasks Counter** — Real-time persistent overview of your total pending workload.
- **⚡ One-Click Actions** — Engineered for speed: instantly complete, edit, or delete tasks directly from the dashboard.
- **📖 Detailed Task View** — Rich description support with perfectly formatted date and time metadata.
- **📈 Task Progress Tracking** — Granular completion updates (**0–100%**) with support for marking tasks as "Unsuccessful" for comprehensive productivity auditing.
- **📓 Personal Notes** — A dedicated space for random thoughts and ideas with a minimalist editor and instant search.
- **⏱️ Focus Stopwatch** — Start a stopwatch immediately or save it for later. Pause and resume timers, record session outcomes, and restore stopped sessions from history.
- **📱 Install Anywhere (Progressive Web App)** — Engineered with PWA support, allowing native-like installation.
  - **Mobile:** Open the hosted link in your browser, tap the browser menu, and select "**Add to Home screen**".
  - **Desktop/Laptop:** Click the **Install** icon located directly inside the browser's URL address bar.
  - > **⚠️ Browser Compatibility Note:** It is highly recommended to use **Google Chrome** for installation. Some browsers (like Brave) may occasionally block PWA prompts or hide the install buttons on both mobile and desktop platforms.

## 🛡️ Privacy & Security

- **Sign-in** — Firebase checks your email and password. Vercel checks the security key and issues proof for the verified session.
- **Firestore access** — The rules require a verified session and record ownership.
- **App Lock** — An optional local PIN adds privacy on shared devices. Resetting the PIN requires the password and security key.
- **Device activity** — View active and previous sign-in sessions.

---

## 🏗️ Technical Highlights

### ⚡ Cutting-Edge Stack

- **React 19 & Vite 8**: Built on the bleeding edge for optimal developer experience and sub-second HMR.
- **Tailwind CSS 4**: Utilizing the latest JIT engine for ultra-lightweight production CSS.
- **Framer Motion**: Purpose-built micro-interactions that make the UI feel alive and responsive.
- **Offline access (PWA)** — Workbox and Firestore cache supported screens and data. A new verified session requires a connection.

### 🧠 Advanced Architecture

- **Persistent Firestore Cache**: Custom implementation of `persistentLocalCache` for instant data access even on cold starts.
- **Atomic Context State**: State management split via dedicated Context Providers (Auth, AppLock, Tasks, Notes, Stopwatch) to minimize re-renders.
- **Intelligent Deduplication**: Module-level session management to prevent duplicate Firestore writes during React's StrictMode double-mounts.

---

## 🛠️ Installation & Setup

Use Node.js 24 and pnpm.

```bash
git clone https://github.com/YashMishra0101/your-personal-task-manager.git
cd your-personal-task-manager
pnpm install
cp .env.example .env
```

### Firebase

1. Create your own Firebase project and register a web app. Fill in the `VITE_FIREBASE_*` fields in your local `.env` using the web app configuration and [`.env.example`](.env.example).
2. Enable **Email/Password** in Firebase Authentication. Create your account in **Authentication → Users** and copy its User UID. Each deployment uses one configured account.
3. Create a Firestore database in Production mode. This repository includes the [security rules](firestore.rules) and [indexes](firestore.indexes.json).

### Server environment

| Variable | Value |
| --- | --- |
| `APP_SECURITY_KEY` | A new randomly generated secret you enter after signing in. |
| `APP_ALLOWED_UID` | Your account's User UID from Firebase Authentication. |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | The full service account JSON from the same Firebase project. The account needs to read Firebase Auth users and read and write the Firestore attempt counter. |

Set these variables in your ignored local `.env` and in your Vercel project's server-side environment settings. Keep them out of Git and leave off the `VITE_` prefix. For local development, put the service account JSON on one line inside single quotes and preserve its escaped newlines.

### Local development

```bash
pnpm dev
```

The [Vite middleware](dev/security-key-api.js) serves the local API using the same [verification handler](api/verify-security-key.js) as Vercel. Restart the dev server after editing `.env`.

### Vercel Node.js runtime

Under **Vercel → Project Settings → Environment Variables**, add `NODE_OPTIONS` as **Config** for **Production** and set its value to `--experimental-require-module`. If `NODE_OPTIONS` already exists, append the flag to its value.

Save the variable before deploying. For an existing deployment, open **Deployments**, select the latest production deployment, and choose **Redeploy**. This prevents the `ERR_REQUIRE_ESM` crash when the Firebase Admin dependency loads `jose`. [Vercel Node.js runtime documentation](https://vercel.com/docs/functions/runtimes/node-js/advanced-node-configuration#experimental-nodejs-require-of-es-module)

### Deploy or upgrade

1. Set the Firebase web configuration and server variables on Vercel, then deploy the app and its API together.
2. Publish [`firestore.rules`](firestore.rules) in the same Firebase project and deploy the [indexes](firestore.indexes.json) if needed. For an existing deployment, backfill `userId` on any legacy task documents that lack it before publishing the rules.
3. Sign in with your email, password, and new key. If upgrading from the older key flow, confirm your data loads before deleting the legacy `security/key` document.

### Security integration test

Use Java 25 to run the Firebase Auth and Firestore emulators. This test uses a demo project and test credentials.

```bash
pnpm dlx firebase-tools@16.0.1 emulators:exec --project demo-personal-task-manager --only auth,firestore "node --test tests/security-key.test.js"
```

---

## 🤝 Contributing

This is a developer-friendly project! We value:

- **Clean Code**: Follow the existing ESLint and Prettier configs.
- **Performance**: Keep the bundle size small and logic efficient.
- **UX**: Ensure every new feature feels premium.

---

## 📄 License & Attribution

See the [repository license](LICENSE) for the custom MIT-style terms and the attribution requirement. The license requires a visible link to the original repository when using, modifying, or distributing the project.

> "Great things are done by a series of small things brought together."

<div align="center">

### Built by [Yash RK Mishra](https://github.com/YashMishra0101) with AI tools 👨‍💻

[![LinkedIn](https://img.shields.io/badge/LinkedIn-0077B5?style=for-the-badge&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/yash-mishra-356280223/)
[![X](https://img.shields.io/badge/X-000000?style=for-the-badge&logo=x&logoColor=white)](https://x.com/YashRKMishra1)

</div>
