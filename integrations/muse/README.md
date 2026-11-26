# Only Vault AI on Muse

Muse uses Only Vault AI as a **custom connector**, the same way the [muse-vault flight integration](https://github.com/wardumb-t3/safe-flight-booking-muse) works. The key goes into Muse's secure credential field, not the chat.

1. Open the setup page, choose **Muse**, pick a sample persona, sign in with your email, and keep the recommended checks.
2. Paste the settings the page shows into Muse. They ask Muse to create the **Only Vault AI** connector and follow [guide.md](guide.md), served by the setup page at `/guides/muse.md`.
3. When Muse asks for the key, put it in its secure credential field.
4. Ask: *"Use Only Vault AI: am I over 18?"*

To book flights, turn on **Flight bookings** during setup. Muse then searches and holds flights, and the user pays on the checkout page.
