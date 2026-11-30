# MIKA release checks

Run `npm ci`, `npm test`, and `npm run www` from the repository root. The web build bundles the Capacitor bridge from the lockfile. Run `npx playwright-core install chromium` and `npm run test:browser` for the browser regression suite. The browser suite serves the generated web bundle and uses synthetic data.

## Xcode

1. Run `npm run www` and `npx cap sync ios`, then open `ios/App/App.xcworkspace`. Build and run the MIKA target.
2. Verify email and Google sign-in, sign-out during loading, and switching between two test accounts. Verify the native Google OAuth return under `com.mika.cloud://login-callback`.
3. Check Monday-first calendar layout, month thumbnails, portrait and landscape previews, and video play and seek from calendar, MIKA albums, and Drive albums. Test on a small iPhone and one with a Dynamic Island.
4. Download a MIKA photo, Drive photo, and video to Photos. Verify permission prompts, the MIKA album, and cancellation.
5. Open People, scan a library with repeated faces, group shots, and older photos, then open a face album and return. Verify scanning recovery after going offline and confirm grouping ends with the current app session.

## Supabase and Google Drive

1. Use a staging project and two test accounts. Verify that photo, album, recovery, and Drive connection records are isolated by account.
2. Load a library with over 1,000 rows and test a signed URL after expiry.
3. Upload fixtures using MIKA Cloud, Drive, and both. Interrupt the connection during metadata writing, retry, and compare the original file IDs and metadata.
4. Deploy the repository version of the Drive Edge Function to staging. Test Drive status and preflight from iOS, the flat folder index, thumbnail and download access, and video range seeks. Verify separate Drive accounts, missing folders, expired tokens, folder Trash recovery, and both manual and automatic backup.
5. Verify that deleting and restoring test media leaves the expected original and metadata in each provider.

A passing web build and browser suite are separate from signing, native playback, Store submission, and staging validation. The original static `preview.html` is a historical demo. Use `npm run test:browser` for the current application bundle.

## Drive and upload regression

- After deploying the updated Edge Function, reconnect the same test Drive account and verify the backup folder ID is reused. When a folder is already configured, the connection keeps its selection.
- Upload using MIKA Cloud + Google Drive. Interrupt the connection after the cloud item appears, then retry the backup from Profile → Google Drive. Verify one library record and one original in each provider. If the library details could not be written, use Pending details → Recover.
- Use Profile → Google Drive → Sync from Drive to choose folders for each connected Drive account. Select subfolders explicitly. Verify Pause, Resume, and Cancel. In the upload sheet, test the same controls on a slow connection and check the status of files that already finished.
- Restore an item from Recently Deleted, reload the library, and open the restored item. Keep any older duplicate files in place during regression testing.
