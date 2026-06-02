# Steem KYC Verification System

A decentralized, blockchain-based KYC (Know Your Customer) verification platform built on top of the Steem blockchain. This application allows users to request verification securely and enables designated verifiers to review and approve or reject submissions without handling sensitive data directly on the public chain.

---

## 🇺🇦 Українська

### Про проєкт
Система децентралізованої верифікації KYC на блокчейні Steem. Дозволяє користувачам безпечно подавати заявки на верифікацію, а верифікаторам — перевіряти їх і надавати рішення.

### Як це працює
1.  **Подача заявки:** Заявник шифрує документ симетричним ключем (AES), а сам ключ шифрує асиметрично за допомогою публічного ключа верифікатора.
2.  **Транзакція:** Шифровані дані відправляються через блокчейн Steem у вигляді `custom_json` операції (`kyc_verification_v1`) за допомогою Steem Keychain.
3.  **Верифікація:** Верифікатор сканує блокчейн, дешифрує дані та перевіряє особистість.
4.  **Рішення:** Верифікатор відправляє рішення (`kyc_decision_v1`) через `custom_json` операцію.
5.  **Статус:** Заявник перевіряє статус своєї заявки у застосунку.

---

## 🇬🇧 English

### About the Project
A decentralized KYC verification system on the Steem blockchain. It allows users to submit KYC requests securely and enables verifiers to review submissions and record decisions on the blockchain.

### How it works
1.  **Submission:** The applicant encrypts the document with a symmetric key (AES), and the AES key is encrypted asymmetrically using the Verifier's public key.
2.  **Transaction:** Encrypted data is broadcasted to the Steem blockchain as a `custom_json` operation (`kyc_verification_v1`) using Steem Keychain.
3.  **Verification:** The verifier scans the blockchain, decrypts the payload, and verifies the applicant.
4.  **Decision:** The verifier broadcasts the decision (`kyc_decision_v1`) via a `custom_json` operation.
5.  **Status:** The applicant checks their application status directly in the application.

---

## Технології / Technology Stack

*   **Language:** TypeScript
*   **Framework:** React
*   **Styling:** Tailwind CSS
*   **Blockchain Integration:** Steem API, Steem Keychain
*   **Security:** AES symmetric encryption, Asymmetric encryption (encryption of AES keys)
*   **Image Handling:** steemitimages.com
