const mirrorFiles = new Set(['.github/workflows/cnb-sync.yml', '.github/scripts/cnb_release.py']);

module.exports = async function guiBuildCurrent(github, owner, repo, built) {
  if (!/^[0-9a-f]{40}$/.test(built)) return false;
  const {data: head} = await github.rest.repos.getCommit({owner, repo, ref: 'main'});
  if (head.sha === built) return true;
  // Pin both ends so a moving branch cannot change the comparison mid-request.
  const {data} = await github.rest.repos.compareCommitsWithBasehead({
    owner, repo, basehead: built + '...' + head.sha, per_page: 1,
  });
  return data.status === 'ahead' && Array.isArray(data.files) &&
    data.files.length > 0 && data.files.length <= mirrorFiles.size &&
    data.files.every(file => mirrorFiles.has(file.filename) &&
      (!file.previous_filename || mirrorFiles.has(file.previous_filename)));
};
