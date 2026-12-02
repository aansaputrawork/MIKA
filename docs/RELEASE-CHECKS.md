# MIKA release checks

Run `npm ci`, `npm test`, and `npm run www` from the repository root. The web build bundles the Capacitor bridge from the lockfile. Run `npx playwright-core install chromium` and `npm run test:browser` for the browser regression suite. The browser suite serves the generated web bundle and uses synthetic data.

## Xcode

1. Run `npm run www` and `npx cap sync ios`, then open `ios/App/App.xcworkspace`. Build and run the MIKA target.
2. Verify email and Google sign-in, sign-out during loading, and switching between two test accounts. Verify the native Google OAuth return under `com.mika.cloud://login-callback`.
3. Check Monday-first calendar layout, month thumbnails, portrait and landscape previews, and video play and seek from calendar, MIKA albums, and Drive albums. Test on a small iPhone and one with a Dynamic Island.
4. Download a MIKA photo, Drive photo, and video to Photos. Verify permission prompts, the MIKA album, and cancellation.
5. Open People, scan a library with repeated faces, group shots, and older photos, then open a face album and return. Verify scanning recovery after going offline. Rename and merge groups, reopen MIKA to confirm persistence on that device, then switch accounts to check isolation.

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

## Staging isolation checks

From the repository root, run `node scripts/check-staging.mjs` with `MIKA_STAGING_ANON_KEY`, `MIKA_STAGING_EMAIL_A`, `MIKA_STAGING_PASSWORD_A`, `MIKA_STAGING_EMAIL_B`, and `MIKA_STAGING_PASSWORD_B` supplied through your local environment. Use two dedicated users in `mika-staging`. The script uses ordinary user sessions, checks database and Storage isolation, verifies an exact copy of the original bytes, and cleans up its fixtures. Use the media scenarios above for live pause/resume, Drive backups, and network interruption because the isolation script does not write to Google Drive.

After updating the `drive` Edge Function in staging, run **Sync now** twice on the same selected folders. Add a test media file between runs. The first run builds an index and the second reads the Drive Changes feed. Check changing the folder selection, cancellation, and retry after a disconnected network, including a shared drive if one is available. Library entries for existing Drive files remain linked to their originals.

## iOS beta sign-off

- [ ] Build `ios/App/App.xcworkspace` with scheme `App` on a simulator and a signed iPhone. Verify sign-in, account switching and Google Drive OAuth.
- [ ] Download one large Cloud video and one large Drive video to Photos. Verify progress, Pause/Resume, Cancel, filename, and playback of the saved video. Test on a slow link with the iPhone available.
- [ ] Open a library with more than 1,000 items, load additional gallery pages, open a viewer, and test bulk selection. Use Xcode Instruments Allocations and Time Profiler to record cold launch, scrolling, and large video download memory on the device.
- [ ] Check Photos permission copy, privacy disclosures for the release, production project configuration, the signing team for bundle ID `com.mika.cloud`, and the next build number before archiving.
- [ ] In Xcode, select a generic iOS device, archive the release build, validate it in Organizer, and upload to App Store Connect. After processing, assign the build to the internal TestFlight group. [Apple’s Xcode distribution guide](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases)

## MIKA naming upgrade

The app reads the original configuration and pending recovery entries during upgrade. Recovery entries are moved to the MIKA journal without dropping entries for other accounts. Migration `005_mika_storage_policy_name.sql` records the version without modifying the managed Storage policy. The existing policy name is internal and its access rules are defined in `001_base_tables.sql`. Run the two-account check on staging before applying the release to production.
