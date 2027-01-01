package cn.tianshu.pocket;

import android.content.ComponentName;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;

/** Resolve a general-purpose browser with a placeholder URL before handling any private link. */
final class BrowserTarget {
    final ComponentName component;
    final String label;

    private BrowserTarget(ActivityInfo info,PackageManager manager){
        component=new ComponentName(info.packageName,info.name);
        label=info.applicationInfo.loadLabel(manager).toString()
                .replaceAll("[\\p{C}\\p{Zl}\\p{Zp}]"," ").trim();
    }
    private static Intent browse(String address){
        return new Intent(Intent.ACTION_VIEW,Uri.parse(address)).addCategory(Intent.CATEGORY_BROWSABLE);
    }

    static List<BrowserTarget> available(PackageManager manager, boolean secure){
        // No DNS or navigation. Exclude deep-link handlers that claim only particular hosts.
        Intent probe=browse(secure?"https://example.invalid/":"http://example.invalid/");
        LinkedHashMap<String,BrowserTarget> all=new LinkedHashMap<>();
        for(ResolveInfo found:manager.queryIntentActivities(probe,
                PackageManager.MATCH_DEFAULT_ONLY|PackageManager.GET_RESOLVED_FILTER)){
            ActivityInfo info=found.activityInfo;
            IntentFilter filter=found.filter;
            if(info==null||!info.exported||filter==null||filter.countDataAuthorities()!=0
                    ||filter.countDataPaths()!=0||filter.countDataSchemeSpecificParts()!=0)continue;
            if(!all.containsKey(info.packageName))all.put(info.packageName,new BrowserTarget(info,manager));
        }
        ResolveInfo preferred=manager.resolveActivity(probe,PackageManager.MATCH_DEFAULT_ONLY);
        ArrayList<BrowserTarget> result=new ArrayList<>();
        if(preferred!=null&&preferred.activityInfo!=null){
            BrowserTarget browser=all.get(preferred.activityInfo.packageName);
            if(browser!=null)result.add(browser);
        }
        if(result.isEmpty())result.addAll(all.values());
        return result;
    }

    Intent open(String address){
        // Never give private links to an implicit chooser, custom scheme or arbitrary URL handler.
        return browse(address).setComponent(component);
    }
}
