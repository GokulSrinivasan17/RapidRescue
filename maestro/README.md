# RapidRescue Maestro E2E Flows

Install Maestro CLI (`https://maestro.mobile.dev/`) and attach an Android device/emulator with the preview/dev APK installed.

```bash
# 1. Patient login -> Hold SOS -> 5s Cancel countdown
PATIENT_MOBILE=9876543210 PATIENT_PASSWORD=... maestro test maestro/patient-sos-cancel.yaml

# 2. Admin login -> Approve pending driver
ADMIN_MOBILE=9999999999 ADMIN_PASSWORD=... maestro test maestro/admin-approve-driver.yaml

# 3. Driver login -> Go Online -> Accept -> Stepper -> Complete
DRIVER_MOBILE=9111111111 DRIVER_PASSWORD=... maestro test maestro/driver-trip-complete.yaml
```
