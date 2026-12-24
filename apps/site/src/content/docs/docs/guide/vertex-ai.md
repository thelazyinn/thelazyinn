---
title: Google Vertex AI, step by step
description: How to get a Google Vertex AI key for The Lazy Inn, and what to do when it is refused.
---

Vertex AI is Google Cloud’s way to the Gemini models: stories, pictures, voices and dictation with one key. Google names no number of requests per day for it, so it suits [voice mode](/docs/guide/voice-mode) better than a key from AI Studio.

Getting the key takes longer than with other services, about ten minutes the first time. If you only want to try Gemini, a key from [AI Studio](https://aistudio.google.com/app/apikey) is much quicker.

:::caution[It costs money]
Google bills you for what you use. Before you start, you can set up an email warning under [Budgets & alerts](https://console.cloud.google.com/billing/budgets). A budget only warns you. It doesn’t stop the spending.
:::

## 1. Make a project

1. Open the [Google Cloud console](https://console.cloud.google.com/projectcreate) and sign in.
2. Create a project, or choose one you already have.
3. Link it to a billing account on the [Billing page](https://console.cloud.google.com/billing/projects).
4. Note the **project ID** or the **project number**. Both are on the [project’s welcome page](https://console.cloud.google.com/welcome). You need one of them in step 5.

For every step after this, check that the same project is chosen at the top of the page.

## 2. Turn on the API

Open the [page of the API](https://console.cloud.google.com/apis/library/aiplatform.googleapis.com) (`aiplatform.googleapis.com`) and press **Enable**.

## 3. Create a service account

A **service account** is a kind of user that belongs to your project. Your key will act for it, so it has to be allowed to use the models. Do this before you create the key.

1. Open [Create service account](https://console.cloud.google.com/iam-admin/serviceaccounts/create).
2. Give it a name, such as `lazy-inn`, and continue.
3. Choose the role **Agent Platform User**. If you can’t find it by name, search for `roles/aiplatform.user`.
4. Finish.

If you already have a service account with this role, you can use that one.

## 4. Create the key

1. Open [Credentials](https://console.cloud.google.com/apis/credentials), press **Create credentials** and choose **API key**.
2. Choose the service account from step 3 for the key. This is the step that is easy to miss.
3. If you are asked which APIs the key may use, choose the one from step 2.
4. Create the key, copy it and keep it somewhere safe. Whoever has it can spend your money.

:::note
Google’s [API keys page in the studio](https://console.cloud.google.com/agent-platform/studio/settings/api-keys) also creates keys, but it doesn’t let you choose the service account. Such a key can be refused, even after you give its account the role.
:::

A key from AI Studio doesn’t work here. The free “express mode” keys don’t include the voices.

## 5. Connect it in the app

1. Open **Settings → Connections**, add a connection and choose **Google Vertex AI**.
2. Paste the key.
3. Enter your project’s ID or number under **Google Cloud project**.
4. Press **Connect**, then choose your models under **Settings → Models**.

## If something goes wrong

| What you see | What to do |
| :--- | :--- |
| **The key is missing a permission** | The service account behind the key doesn’t have the role from step 3. New roles can take a few minutes. If it still doesn’t work, create a new key as in step 4 and choose the account yourself. |
| **The AI service refused the key** | Copy the key again, and check that it is from step 4 and not from AI Studio. |
| A model isn’t found, or the voices don’t work | Enter your project in the connection. Without it, Google picks a region near you, and many regions don’t have every model. |
| You can’t create a key | Check that billing and the API are on. In a company account, a rule may forbid such keys. Your administrator can allow them. |

## Other ways you may know

- **A JSON file.** Some apps ask for the file of a service account. The Lazy Inn uses a key instead, so there is no file to upload.
- **Global or a region.** With a project entered, the app uses Google’s global address, which has the newest voices. To keep requests in the US or the EU, connect first, then press **Edit** beside the connection, open **Advanced**, change the address and paste the key again. For the EU it is `https://aiplatform.eu.rep.googleapis.com/v1/projects/YOUR-PROJECT/locations/eu/publishers/google`, and for the US the same with `us` in both places. Not every model is offered there.
