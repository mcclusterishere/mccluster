using System;
using System.Linq;
using System.Net.NetworkInformation;
using System.Threading;
using System.Threading.Tasks;

namespace McClusterDesktop
{
    internal sealed partial class PrimeChatForm
    {
        private const string LocalLocked = "Prime chat is locked. Open Owner account, sign in and connect to verify this account.";
        private OwnerLocalScope localOwner;
        private JobStore ownerStore;
        private string localOwnerError = LocalLocked;
        private readonly SemaphoreSlim localChecks = new SemaphoreSlim(1, 1);

        private async Task<OwnerLocalScope> VerifyLocalNow()
        {
            await localChecks.WaitAsync();
            try
            {
                if (IsDisposed || core == null) throw new InvalidOperationException("The owner workspace is unavailable.");
                return await core.VerifyOwnerLocalAsync();
            }
            finally { localChecks.Release(); }
        }

        private void ObserveOwnerAvailability()
        {
            var watch = new System.Windows.Forms.Timer { Interval = 30000 };
            bool polling = false;
            watch.Tick += async delegate {
                if (polling || !Visible || checking || ownerPresentationHidden || !IsLocal || localOwner == null) return;
                polling = true;
                int version = ownerViewVersion;
                var previous = localOwner;
                string failure = null;
                try
                {
                    var verified = await VerifyLocalNow();
                    if (!SameLocalOwner(previous, verified)) failure = "The signed-in account changed.";
                }
                catch (Exception ex) { failure = ex.Message; }
                finally { polling = false; }
                if (!IsDisposed && version == ownerViewVersion && IsLocal && SameLocalOwner(localOwner, previous) && failure != null)
                    LoseLocalAuthority(failure);
            };
            NetworkAvailabilityChangedEventHandler network = delegate(object sender, NetworkAvailabilityEventArgs change) {
                if (change.IsAvailable || IsDisposed || !IsHandleCreated) return;
                try { BeginInvoke((Action)delegate {
                    if (!IsDisposed && IsLocal && (checking || localOwner != null)) LoseLocalAuthority("The network is offline.");
                }); }
                catch (InvalidOperationException) { }
            };
            bool watchingNetwork = false;
            Shown += delegate {
                try { NetworkChange.NetworkAvailabilityChanged += network; watchingNetwork = true; }
                catch (NetworkInformationException) { }
                watch.Start();
            };
            FormClosed += delegate {
                watch.Dispose();
                if (watchingNetwork) NetworkChange.NetworkAvailabilityChanged -= network;
            };
        }

        private void LoseLocalAuthority(string reason)
        {
            ConcealOwnerWorkspace();
            LockOwnerChat(reason);
            ownerPresentationHidden = false;
            SelectThread(current);
        }

        private static bool SameLocalOwner(OwnerLocalScope left, OwnerLocalScope right)
        {
            return left != null && right != null && left.OwnerId == right.OwnerId &&
                left.OrganizationId == right.OrganizationId && left.SessionId == right.SessionId;
        }

        private void ForgetLocalOwner()
        {
            if (IsLocal) EndVoiceCall();
            threads.RemoveAll(t => t.Route == "local");
            if (IsLocal) { current = new ThreadView(); threads.Insert(0, current); }
            localOwner = null;
            ownerStore = null;
            localOwnerError = LocalLocked;
        }

        private void LockOwnerChat(string reason)
        {
            ForgetLocalOwner();
            ClearRemoteViews();
            account = null;
            endpoints.Clear();
            localOwnerError = LocalLocked + (string.IsNullOrWhiteSpace(reason) ? "" : " " + reason);
            coreFailure = localOwnerError;
        }

        // This checks only first-party account authority. No prompt or receipt enters the owner request.
        private async Task RefreshLocalOwner(int version)
        {
            try
            {
                if (core == null) throw new InvalidOperationException("The owner workspace is unavailable.");
                var verified = await VerifyLocalNow();
                if (IsDisposed || version != ownerViewVersion) return;
                if (verified == null) throw new InvalidOperationException("The owner workspace did not verify this account.");
                if (account != null && account != verified.SessionId) { ClearRemoteViews(); account = null; endpoints.Clear(); }
                if (!SameLocalOwner(localOwner, verified))
                {
                    ForgetLocalOwner();
                    var authorized = store.OpenOwnerChat(verified.OwnerId, verified.OrganizationId);
                    var restored = await Task.Run(() => {
                        authorized.RecoverInterrupted();
                        return LocalConversation.Restore(authorized);
                    });
                    if (IsDisposed || version != ownerViewVersion) return;
                    localOwner = verified;
                    ownerStore = authorized;
                    foreach (var saved in restored)
                        threads.Add(new ThreadView { Local = saved,
                            LocalModel = saved.Turns.Count == 0 ? null : Json.Str(saved.Turns.Last().Input, "model") });
                    if (restored.Count > 0) current = threads.First(t => t.Route == "local" && t.Local == restored[0]);
                }
                localOwnerError = "";
            }
            catch (Exception ex)
            {
                if (!IsDisposed && version == ownerViewVersion) LockOwnerChat(ex.Message);
            }
        }

        // Check again at the operation, including after inference before presenting a reply.
        // An earlier discovery only determines which controls can be offered.
        private async Task<bool> AdmitLocalAction()
        {
            if (localOwner == null || ownerStore == null || ownerPresentationHidden || core == null) return false;
            int version = ownerViewVersion;
            var selected = current;
            bool wasChecking = checking;
            checking = true;
            MaskOwnerContent();
            try
            {
                var verified = await VerifyLocalNow();
                if (IsDisposed || ownerViewVersion != version || current != selected) return false;
                if (!SameLocalOwner(localOwner, verified))
                    throw new InvalidOperationException("The signed-in workspace changed.");
                return true;
            }
            catch (Exception ex)
            {
                if (!IsDisposed && ownerViewVersion == version)
                {
                    LockOwnerChat(ex.Message);
                }
                return false;
            }
            finally
            {
                checking = wasChecking;
                if (!IsDisposed && ownerViewVersion == version)
                {
                    ownerPresentationHidden = false;
                    SelectThread(current);
                }
            }
        }
    }
}
