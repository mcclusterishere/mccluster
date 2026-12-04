using System;
using System.Collections.Generic;
using System.IO;
using McClusterDesktop;

internal static class OwnerLocalStoreTests
{
    internal static void Run(Action<bool, string> assert)
    {
        const string firstOwner = "10000000-0000-4000-8000-000000000001";
        const string otherOwner = "10000000-0000-4000-8000-000000000002";
        const string firstOrg = "20000000-0000-4000-8000-000000000001";
        const string otherOrg = "20000000-0000-4000-8000-000000000002";
        string root = Path.Combine(Path.GetTempPath(), "equitynet-owner-local-" + Guid.NewGuid().ToString("N"));
        try
        {
            var device = new JobStore(root);
            JobStore first = device.OpenOwnerChat(firstOwner, firstOrg);
            JobStore second = device.OpenOwnerChat(otherOwner, firstOrg);
            JobStore differentOrg = device.OpenOwnerChat(firstOwner, otherOrg);
            assert(first.Root == device.Root && second.Root == device.Root, "owner chats use the original device signing root");

            var legacy = PrimeChatPrivacyTests.SeedLegacy(device, "Legacy device prompt", "Legacy fixture");
            string legacyFile = Path.Combine(device.JobsDir, legacy.Id + ".json");
            assert(device.Get(legacy.Id) == null && device.List().Count == 0 && File.Exists(legacyFile),
                "pre-account Chat records remain on disk and are excluded from standalone Compute and exports");
            assert(LocalConversation.Restore(first).Count == 0, "first owner sign-in does not adopt legacy device chats");

            var thread = new LocalConversation();
            LocalJob job = thread.Create(first, "model", "Owner fixture prompt");
            DesktopTests.SaveChatFixture(first, job, JobState.Done, "Fixture reply", JobStore.Now());
            string keyId;
            using (DeviceKey key = DeviceKey.Load(device.Root)) keyId = key.KeyId;
            assert(LocalConversation.Verifies(job, keyId), "receipt signature and input bind the owner and organization to this device");
            var reopened = new JobStore(root).OpenOwnerChat(firstOwner, firstOrg);
            assert(LocalConversation.Restore(reopened).Count == 1 && reopened.Get(job.Id).Id == job.Id,
                "returning owner recovers the same signed thread from its own partition");
            assert(device.Get(job.Id) == null && second.Get(job.Id) == null && differentOrg.Get(job.Id) == null,
                "legacy compute, other owners and other organizations cannot look up an owner's job");
            assert(LocalConversation.Restore(second).Count == 0 && LocalConversation.Restore(differentOrg).Count == 0,
                "owner histories stay separate from other principals and organizations");

            first.SaveDraft("local-device", "Fixture private draft", "ai.chat", null);
            assert(second.LoadDraft() == null && device.LoadDraft() == null && reopened.LoadDraft() != null,
                "draft storage follows the verified account partition");
            bool rejected = false;
            try { thread.Create(second, "model", "Cross-account follow-up"); } catch (InvalidDataException) { rejected = true; }
            assert(rejected && second.List().Count == 0, "cross-account follow-up is refused before writing a job");

            string filename = job.Id + ".json";
            File.Copy(Path.Combine(first.JobsDir, filename), Path.Combine(second.JobsDir, filename));
            File.Copy(Path.Combine(first.JobsDir, filename), Path.Combine(device.JobsDir, filename));
            assert(second.List().Count == 0 && second.Get(job.Id) == null && device.Get(job.Id) == null,
                "a misplaced signed job never enters an unscoped or foreign ledger");

            job.Input["local_owner_id"] = otherOwner;
            second.Save(job);
            assert(!LocalConversation.Verifies(job, keyId) && LocalConversation.Restore(second).Count == 0,
                "changing an owner ID invalidates the signed history");
            rejected = false;
            try { device.OpenOwnerChat("invalid", firstOrg); } catch (ArgumentException) { rejected = true; }
            assert(rejected, "only canonical account identifiers can select an owner directory");
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, true);
        }
    }
}
