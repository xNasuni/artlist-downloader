// ==UserScript==
// @name        Artlist DL
// @namespace   http://tampermonkey.net/
// @description Allows you to download artlist.io Music & SFX
// @author      Mia @ github.com/xNasuni
// @match       *://*.artlist.io/*
// @grant       GM_xmlhttpRequest
// @connect     cms-public-artifacts.artlist.io
// @connect     cms-artifacts.artlist.io
// @require     https://cdnjs.cloudflare.com/ajax/libs/jszip/3.7.1/jszip.min.js
// @version     3.4
// @run-at	    document-start
// @updateURL   https://github.com/xNasuni/artlist-downloader/raw/main/artlist-downloader.user.js
// @downloadURL https://github.com/xNasuni/artlist-downloader/raw/main/artlist-downloader.user.js
// @supportURL  https://github.com/xNasuni/artlist-downloader/issues
// ==/UserScript==

const LoadedMusicLists = []
const LoadedSfxLists = []
const LoadedSfxsList = []
const LoadedSongsList = []
const LoadedSingleSongList = []
const LoadedSstemsLists = []
const ModifiedMusicButtonColor = '#82ff59'
const ModifiedSfxButtonColor = '#ff90bf'
const ErrorButtonColor = '#ff3333'
const UNKNOWN_DATATYPE = '_unknown'
const NEXTRSC_DATATYPE = '_rsc'
const SINGLE_SOUND_EFFECT_DATATYPE = '_ssfx'
const SINGLE_SONG_DATATYPE = '_ssong'
const MUSIC_ALBUM_PAGETYPE = '_amusic'
const SONGS_PAGETYPE = '_songs'
const MUSIC_PAGETYPE = '_music'
const SFXS_PAGETYPE = '_sfxs'
const SFXP_PAGETYPE = '_sfxp'
const SFX_PAGETYPE = '_sfx'
const SONG_STEMS_PAGETYPE = '_sstem'
const oldXMLHttpRequestOpen = unsafeWindow.XMLHttpRequest.prototype.open
const oldFetch = unsafeWindow.fetch

const warned = new Set()

function oneTimeWarn(...args) {
    const key = JSON.stringify(args)
    if (warned.has(key)) {
        return
    }

    warned.add(key)
    console.warn(...args)
}

var AudioTable
var TBody
var LastChangeObserver
var ActionContainer
var SongPage
var LastInterval = -1
var RequestsInterval = -1
var RSCInterval = -1
var DontPoll = false
var SingleSoundEffectData = 'none'
var SingleSongData = 'none'

async function ShowSaveFilePickerForURL(url, filename) {
    if (!url) {
        throw new Error('no url passed in')
    }

    let blobDataFromURL = null
    const headers = {
        Referer: 'https://artlist.io/',
        ['Sec-Fetch-Dest']: 'audio',
        ['Sec-Fetch-Mode']: 'cors',
        ['Sec-Fetch-Site']: 'same-site',
        Accept: 'audio/webm,audio/ogg,audio/wav,audio/*;q=0.9,application/ogg;q=0.7,video/*;q=0.6,*/*;q=0.5',
        ['Accept-Language']: 'en-US,en;q=0.9',
        ['Accept-Encoding']: 'identity'
    }

    if (false) {
        //typeof GM_xmlhttpRequest !== 'undefined') { // until further notice
        // blobDataFromURL = await new Promise((resolve, reject) => {
        //     GM_xmlhttpRequest({
        //         method: 'GET',
        //         url: url,
        //         headers,
        //         responseType: 'blob',
        //         onload: res => {
        //             if (res.response) resolve(res.response)
        //             else reject(new Error('empty response'))
        //         },
        //         onerror: err => reject(err)
        //     })
        // })
    } else {
        console.warn('using native fetch') //, GM_xmlhttpRequest not found')
        blobDataFromURL = await fetch(url, {
            headers
        }).then(r => r.blob())
    }

    try {
        if (unsafeWindow.showSaveFilePicker) {
            const BlobData = new Blob([blobDataFromURL], {
                type: 'audio/aac'
            })
            const Handle = await unsafeWindow.showSaveFilePicker({
                suggestedName: filename,
                types: [
                    {
                        description: 'AAC File (Compressed MP3)',
                        accept: {
                            'audio/aac': ['.aac']
                        }
                    }
                ]
            })
            const Writable = await Handle.createWritable()
            await Writable.write(BlobData)
            await Writable.close()
        } else {
            const blobURL = URL.createObjectURL(blobDataFromURL)
            const a = document.createElement('a')
            a.href = blobURL
            a.download = filename
            document.body.appendChild(a)
            a.click()
            document.body.removeChild(a)
            URL.revokeObjectURL(blobURL)
        }
    } catch (e) {
        console.error('Error saving file:', e)
    }
}

async function DownloadAndShowSaveFilePickerForURLsZipped(
    files,
    filename,
    callback
) {
    let handle = null

    if (unsafeWindow.showSaveFilePicker) {
        try {
            handle = await unsafeWindow.showSaveFilePicker({
                suggestedName: filename,
                types: [
                    {
                        description: 'ZIP File',
                        accept: { 'application/zip': ['.zip'] }
                    }
                ]
            })
        } catch (e) {
            console.warn('Save picker cancelled or unavailable:', e)
            return
        }
    }

    try {
        const zip = new JSZip()
        const total = files.length

        for (let i = 0; i < total; i++) {
            const file = files[i]
            const blob = await fetch(file.URL).then(r => r.blob())
            zip.file(file.Filename, blob)

            if (typeof callback === 'function') {
                callback(i + 1, total)
            }
        }

        const zipBlob = await zip.generateAsync({ type: 'blob' })

        if (handle) {
            const writable = await handle.createWritable()
            await writable.write(zipBlob)
            await writable.close()
        } else {
            const blobURL = URL.createObjectURL(zipBlob)
            const a = document.createElement('a')
            a.href = blobURL
            a.download = filename
            document.body.appendChild(a)
            a.click()
            document.body.removeChild(a)
            URL.revokeObjectURL(blobURL)
        }
    } catch (e) {
        console.warn('Error saving zip:', e)
    }
}

function Until(testFunc) {
    // https://stackoverflow.com/a/52657929
    const poll = resolve => {
        if (DontPoll) {
            resolve()
        }
        if (testFunc()) {
            resolve()
        } else setTimeout(_ => poll(resolve), 100)
    }
    return new Promise(poll)
}

function GetPagetype() {
    const PathSplit = unsafeWindow.location.pathname.split('/')
    if (
        unsafeWindow.location.host === 'artlist.io' &&
        PathSplit[1] === 'royalty-free-music' &&
        (PathSplit[2] === 'song' || PathSplit[2] === 'artist')
    ) {
        return SONGS_PAGETYPE
    }
    if (
        unsafeWindow.location.host === 'artlist.io' &&
        PathSplit[1] === 'royalty-free-music' &&
        PathSplit[2] === 'album'
    ) {
        return MUSIC_ALBUM_PAGETYPE
    }
    if (
        unsafeWindow.location.host === 'artlist.io' &&
        PathSplit[1] === 'royalty-free-music'
    ) {
        return MUSIC_PAGETYPE
    }
    if (
        unsafeWindow.location.host === 'artlist.io' &&
        PathSplit[1] === 'sfx' &&
        PathSplit[2] === 'track'
    ) {
        return SFXS_PAGETYPE
    }
    if (
        unsafeWindow.location.host === 'artlist.io' &&
        PathSplit[1] === 'sfx' &&
        PathSplit[2] === 'pack'
    ) {
        return SFXP_PAGETYPE
    }
    if (
        unsafeWindow.location.host == 'artlist.io' &&
        (PathSplit[1] === 'sfx' ||
            (PathSplit[1] === 'sfx' &&
                (PathSplit[2] === 'search' || PathSplit[2] === 'pack')))
    ) {
        return SFX_PAGETYPE
    }
    return UNKNOWN_DATATYPE
}

function GetDatatype(Data) {
    var Datatype = UNKNOWN_DATATYPE

    try {
        if (
            Data.data.sfxList != undefined &&
            Data.data.sfxList.songs != undefined
        ) {
            Datatype = SFX_PAGETYPE
        }
    } catch (e) {}
    try {
        if (
            Data.data.songList != undefined &&
            Data.data.songList.songs != undefined
        ) {
            Datatype = MUSIC_PAGETYPE
        }
    } catch (e) {}
    try {
        if (
            Data.data.sfxs != undefined &&
            Data.data.sfxs.length === 1 &&
            Data.data.sfxs[0].similarList != undefined
        ) {
            Datatype = SFXS_PAGETYPE
        }
    } catch (e) {}
    try {
        if (Data.data.pack != undefined && Data.data.pack.songs != undefined) {
            Datatype = SFXP_PAGETYPE
        }
    } catch (e) {}
    try {
        if (
            Data.data.sfxs != undefined &&
            Data.data.sfxs.length === 1 &&
            Data.data.sfxs[0].songName != undefined
        ) {
            Datatype = SINGLE_SOUND_EFFECT_DATATYPE
        }
    } catch (e) {}
    try {
        if (
            Data.data.songs != undefined &&
            Data.data.songs.length === 1 &&
            Data.data.songs[0].songName != undefined
        ) {
            Datatype = SINGLE_SONG_DATATYPE
        }
    } catch (e) {}
    try {
        if (
            Data.data.songs != undefined &&
            Data.data.songs.length === 1 &&
            Data.data.songs[0].similarSongs != undefined
        ) {
            Datatype = SONGS_PAGETYPE
        }
    } catch (e) {}

    try {
        if (
            Data.data.songs != undefined &&
            Data.data.songs.length >= 1 &&
            Data.data.songs[0].stems != undefined
        ) {
            Datatype = SONG_STEMS_PAGETYPE
        }
    } catch (e) {}

    return Datatype
}

function MatchURL(Url) {
    const Pagetype = GetPagetype()
    let URLObject

    try {
        URLObject = new URL(Url)
    } catch (e) {
        return UNKNOWN_DATATYPE
    }

    const hasRsc = URLObject.searchParams.has('_rsc')
    if (hasRsc) {
        return NEXTRSC_DATATYPE
    }

    if (
        Pagetype !== UNKNOWN_DATATYPE &&
        URLObject.host === 'search-api.artlist.io' &&
        (URLObject.pathname === '/v1/graphql' ||
            URLObject.pathname === '/v2/graphql')
    ) {
        return Pagetype
    }

    return UNKNOWN_DATATYPE
}

async function GetSfxInfo(Id) {
    const Query = `query Sfxs($ids: [Int!]!) {
  sfxs(ids: $ids) {
    songId
    songName
    artistId
    artistName
    albumId
    albumName
    assetTypeId
    duration
    sitePlayableFilePath
  }
}
`
    const Variables = {
        ids: [Id]
    }

    const Payload = {
        query: Query,
        variables: Variables
    }

    const Response = await fetch('https://search-api.artlist.io/v1/graphql', {
        method: 'POST',
        headers: {
            'content-type': 'application/json'
        },
        body: JSON.stringify(Payload)
    })
    const JSONData = await Response.json()

    var Data

    try {
        Data = JSONData.data.sfxs[0]
    } catch (e) {}

    if (Data === undefined) {
        return false
    }

    return Data
}

async function GetSongInfo(Id) {
    const Query = `query Songs($ids: [String!]!) {
  songs(ids: $ids) {
    songId
    songName
    artistId
    artistName
    albumId
    albumName
    assetTypeId
    duration
    sitePlayableFilePath
  }
}
`
    const Variables = {
        ids: [Id.toString()]
    }

    const Payload = {
        query: Query,
        variables: Variables
    }

    const Response = await fetch('https://search-api.artlist.io/v1/graphql', {
        method: 'POST',
        headers: {
            'content-type': 'application/json'
        },
        body: JSON.stringify(Payload)
    })
    const JSONData = await Response.json()

    var Data

    try {
        Data = JSONData.data.songs[0]
    } catch (e) {}

    if (Data === undefined) {
        return false
    }

    return Data
}

async function LoadAssetInfo(Id) {
    const Pagetype = GetPagetype()
    if (Pagetype === SFXS_PAGETYPE) {
        SingleSoundEffectData = await GetSfxInfo(Id)
        return true
    }
    if (Pagetype === SONGS_PAGETYPE) {
        SingleSongData = await GetSongInfo(Id)
        return true
    }
    return false
}

function GetAudioTable() {
    return unsafeWindow.document.querySelector(
        'table.w-full.table-fixed[data-testid=AudioTable]'
    )
}

function GetSongPage() {
    return (
        unsafeWindow.document.querySelector('div[data-testid=SongPage]') ||
        unsafeWindow.document.querySelector('div#song-page-react')
    )
}

function GetBanner(SongPage) {
    return SongPage.querySelector('div')
}

function GetActionRow(SongPage) {
    if (window.innerWidth >= 1024) {
        // page layout changes depending on viewport size
        return SongPage.querySelector('div.hidden')
    }
    return SongPage.querySelector('div.block.py-4.px-6')
}

function GetTBody() {
    return (
        unsafeWindow.document.querySelector(
            'div.w-full[data-testid=ComposableAudioList]'
        ) ||
        unsafeWindow.document.querySelector(
            'table[data-testid=AudioTable]>tbody'
        )
    )
}

function GetTBodyEdgeCase() {
    const TBody =
        unsafeWindow.document.querySelector('div[data-testid=Wrapper]') ||
        unsafeWindow.document.querySelector('div[data-testid=ArtistContent]') ||
        unsafeWindow.document.querySelector('div#song-page-tab-panel-1') ||
        unsafeWindow.document.querySelector(
            'div[data-testid=ComposableAudioList]'
        )
    if (TBody === null) {
        return
    }
    if (TBody.parentNode.classList.contains('hidden')) {
        return
    }
    if (
        TBody.querySelector(
            '[data-testid=AudioRow], [data-testid=AlbumRow], [data-testid=SongVariantsWrapper]'
        ) == null
    ) {
        return
    }

    return TBody
}

function GetAudioRowData(AudioRow, Pagetype) {
    var Data = {
        AudioTitle: 'none',
        RawTitle: 'None',
        Artists: [],
        Button: null,
        Pagetype: Pagetype
    }

    if (Pagetype == SONG_STEMS_PAGETYPE) {
        const title = AudioRow.querySelector(
            'span[data-testid=stems-player-stem-name]'
        )
        const button = AudioRow.querySelector(
            'button[data-testid=DownloadButton]'
        )

        if (!title || !button) {
            const title2 = AudioRow.querySelector(
                'span[data-testid=stems-player-song-name], div[data-testid=audio-name]'
            )
            const artists2 = AudioRow.querySelector(
                'span[data-testid=stems-player-song-artist], div[data-testid=artist-name]'
            )

            Data.AudioTitle = title2.innerText.trim()
            Data.RawTitle = title2.innerText
            for (const artist of artists2.innerText.split(', ')) {
                Data.Artists.push(artist)
            }
            return Data
        }

        Data.AudioTitle = title.innerText.trim()
        Data.RawTitle = title.innerText
        Data.Button = button
        return Data
    }

    var AlbumsAndArtists = AudioRow.querySelector(
        'td[data-testid=AlbumsAndArtists]'
    )
    var DataAndActions = AudioRow.querySelector(
        'td[data-testid=DataAndActions]'
    )

    if (Pagetype === SONGS_PAGETYPE) {
        AlbumsAndArtists = AudioRow.querySelector(
            'div[data-testid=AudioDetails]'
        )
        DataAndActions = AudioRow.querySelector(
            'div[data-testid=AnimatedToggleContainer]'
        )
    }

    if (Pagetype == MUSIC_PAGETYPE || Pagetype == MUSIC_ALBUM_PAGETYPE) {
        AlbumsAndArtists = AudioRow.querySelector(
            'div.flex[data-testid=AudioDetails]'
        )
        DataAndActions = AudioRow.querySelector(
            'div[data-testid=AnimatedToggleContainer]'
        )
    }

    if (!DataAndActions) {
        console.warn('DataAndActions not found in', Pagetype, AudioRow)
    }

    var Button =
        DataAndActions.querySelector("button[aria-label='download']") ||
        DataAndActions.querySelector("button[aria-label='Download']")

    if (Button) {
        Data.Button = Button
    }

    if (AlbumsAndArtists == null || DataAndActions == null) {
        return Data
    }

    const AudioTitle = AlbumsAndArtists.querySelector(
        'a.truncate[data-testid=Link]'
    )
    const Artists = AlbumsAndArtists.querySelectorAll(
        'a.truncate.text-gray-200[data-testid=Link]'
    )

    if (AudioTitle) {
        Data.AudioTitle = AudioTitle.childNodes[0].textContent.trim()
        Data.RawTitle = Data.AudioTitle
    }
    if (Artists) {
        for (const Artist of Artists) {
            Data.Artists.push(Artist.textContent.replaceAll(',', '').trim())
        }
    }

    if (
        Data.AudioTitle === 'none' &&
        Data.Artists.length === 0 &&
        Data.Button == null
    ) {
        return false
    }
    if (
        (Data.AudioTitle === 'none' || Data.Artists.length === 0) &&
        Data.Button !== null
    ) {
        Data.Button.style.color = ErrorButtonColor
    }

    return Data
}

function GetBannerData(SongPage, Pagetype) {
    const Data = {
        AudioTitle: 'none',
        RawTitle: 'none',
        Artists: [],
        Button: null,
        Pagetype: Pagetype
    }

    const Banner = GetBanner(SongPage)
    const ActionRow = GetActionRow(SongPage)

    if (Banner === null || ActionRow === null) {
        return false
    }

    const Titles = Banner.querySelectorAll('h1')
    const Artists = Banner.querySelectorAll('a[data-testid=Link]')
    const Button = ActionRow.querySelector(
        "button[aria-label='direct download']"
    )

    if (Titles.length != 1 || Artists.length <= 0 || Button == null) {
        return Data
    }

    Data.AudioTitle = Titles[0].textContent
    Data.RawTitle = Data.AudioTitle
    Data.Button = Button

    for (const Artist of Artists) {
        Data.Artists.push(Artist.textContent.replaceAll(',', '').trim())
    }

    if (
        Data.AudioTitle === 'none' &&
        Data.Artists.length == 0 &&
        Data.Button == null
    ) {
        return false
    }
    if (
        (Data.AudioTitle === 'none' || Data.Artists.length == 0) &&
        Data.Button != null
    ) {
        Data.Button.style.color = ErrorButtonColor
        Data.Button.style.borderColor = ErrorButtonColor
    }

    return Data
}

function MakeFilename(AssetData, Datatype) {
    const NoAlbum = AssetData.albumId === undefined
    return `${Datatype === MUSIC_PAGETYPE || Datatype === SONGS_PAGETYPE || Datatype === SONG_STEMS_PAGETYPE ? (Datatype == SONG_STEMS_PAGETYPE ? 'Music Stem' : 'Music') : 'Sfx'} ${AssetData.artistName} - ${AssetData.songName} ${AssetData.songName != AssetData.albumName ? `on ${AssetData.albumName} ` : ''}(${AssetData.artistId}.${NoAlbum ? '' : AssetData.albumId + '.'}${AssetData.songId})`
}

function WriteAudio(RowData, AudioData) {
    const Pagetype = RowData.Pagetype
    const ChosenColor =
        Pagetype === MUSIC_ALBUM_PAGETYPE ||
        Pagetype === MUSIC_PAGETYPE ||
        Pagetype === SONGS_PAGETYPE ||
        Pagetype == SONG_STEMS_PAGETYPE
            ? ModifiedMusicButtonColor
            : ModifiedSfxButtonColor
    const FileName = MakeFilename(AudioData, Pagetype)
    RowData.Button.setAttribute('artlist-dl-processed', 'true')
    RowData.Button.style.color = ChosenColor
    RowData.Button.addEventListener(
        'click',
        function (event) {
            event.stopImmediatePropagation() // prevent premium popup upsell
            ShowSaveFilePickerForURL(
                AudioData.sitePlayableFilePath || AudioData.playableFileUrl,
                FileName + '.aac'
            )
        },
        true
    )
}

function WriteBanner(BannerData, AudioData) {
    const Pagetype = BannerData.Pagetype
    const ChosenColor =
        Pagetype === MUSIC_PAGETYPE ||
        Pagetype === SONGS_PAGETYPE ||
        Pagetype == SONG_STEMS_PAGETYPE
            ? ModifiedMusicButtonColor
            : ModifiedSfxButtonColor
    const FileName = MakeFilename(AudioData, Pagetype)
    BannerData.Button.setAttribute('artlist-dl-processed', 'true')
    BannerData.Button.style.color = ChosenColor
    BannerData.Button.style.borderColor = ChosenColor
    BannerData.Button.addEventListener(
        'click',
        function (event) {
            event.stopImmediatePropagation() // prevent premium popup upsell
            ShowSaveFilePickerForURL(
                AudioData.sitePlayableFilePath || AudioData.playableFileUrl,
                FileName + '.aac'
            )
        },
        true
    )
}

function MatchAudioToRow(AudioData, RowData, SkipArtistCheck) {
    return (
        (AudioData.songName || AudioData.name).trim() ===
            RowData.RawTitle.trim() &&
        (SkipArtistCheck ||
            RowData.Artists.indexOf(AudioData.artistName.trim()) != -1)
    )
}

function cloneref(object) {
    return {
        ...object
    }
}

function GetAudioDataFromRowData(RowData, OptionalStemParentData) {
    if (RowData.Pagetype == SFX_PAGETYPE) {
        if (LoadedSfxLists.length <= 0) {
            oneTimeWarn('No loaded sound effects to loop through.')
            return
        }
        for (const SfxList of LoadedSfxLists) {
            for (const SfxData of SfxList) {
                if (MatchAudioToRow(SfxData, RowData)) {
                    return SfxData
                }
            }
        }
    }
    if (
        RowData.Pagetype == MUSIC_PAGETYPE ||
        RowData.Pagetype == MUSIC_ALBUM_PAGETYPE
    ) {
        if (LoadedMusicLists.length <= 0) {
            oneTimeWarn('No loaded songs to loop through.')
            return
        }
        for (const MusicList of LoadedMusicLists) {
            for (const SongData of MusicList) {
                if (MatchAudioToRow(SongData, RowData)) {
                    return SongData
                }
            }
        }
    }
    if (
        RowData.Pagetype == SFXS_PAGETYPE ||
        RowData.Pagetype == SFXP_PAGETYPE
    ) {
        if (LoadedSfxsList.length <= 0) {
            oneTimeWarn('No loaded sfxs to loop through.')
            return
        }
        for (const SfxsList of LoadedSfxsList) {
            for (const SfxData of SfxsList) {
                if (MatchAudioToRow(SfxData, RowData)) {
                    return SfxData
                }
            }
        }
    }
    if (RowData.Pagetype == SONGS_PAGETYPE) {
        if (LoadedSongsList.length <= 0 && LoadedSingleSongList.length <= 0) {
            oneTimeWarn('No loaded songs to loop through.')
            return
        }
        for (const SongsList of LoadedSongsList) {
            for (const SongData of SongsList) {
                if (MatchAudioToRow(SongData, RowData)) {
                    return SongData
                }
            }
        }
        for (const SongData of LoadedSingleSongList) {
            if (MatchAudioToRow(SongData, RowData)) {
                return SongData
            }
        }
    }

    if (RowData.Pagetype == SONG_STEMS_PAGETYPE) {
        if (LoadedSstemsLists.length <= 0) {
            oneTimeWarn('No loaded song stems to loop through.')
            return
        }
        for (const StemData of LoadedSstemsLists) {
            for (const Stem of StemData) {
                if (Stem.id == RowData.StemId) {
                    const clonedData = cloneref(OptionalStemParentData)
                    clonedData.sitePlayableFilePath = Stem.playableFileUrl
                    clonedData._songName = clonedData.songName
                    clonedData._albumName = clonedData.albumName
                    clonedData.songName = `${Stem.name} of ${clonedData._songName}`
                    return clonedData
                }
            }
        }
    }

    oneTimeWarn(
        "Couldn't find loaded songs for data:",
        RowData,
        'pagetype:',
        RowData.Pagetype
    )
}

function getReactInternal(element) {
    const goodKey = unsafeWindow.Object.keys(element).find(v =>
        v.startsWith('__reactFiber')
    )
    if (!goodKey) {
        return
    }
    return element[goodKey]
}

function OnRowAdded(AudioRow, RowData, AudioData) {
    if (AudioData !== undefined) {
        WriteAudio(RowData, AudioData)
    } else {
        oneTimeWarn('No data given for row', RowData)
        if (RowData.Button !== null) {
            RowData.Button.style.color = ErrorButtonColor
        }
    }
}

function OnAudioRowAdded(AudioRow) {
    if (AudioRow.hasAttribute('artlist-dl-processed')) {
        return
    }
    if (AudioRow.classList.contains('hidden')) {
        return
    }
    const RowData = GetAudioRowData(AudioRow, GetPagetype())
    const AudioData = GetAudioDataFromRowData(RowData)

    OnRowAdded(AudioRow, RowData, AudioData)
}

function WriteStem(StemData, StemAudioData) {
    const ChosenColor = ModifiedMusicButtonColor
    const FileName = MakeFilename(StemAudioData, SONG_STEMS_PAGETYPE)
    StemData.Button.setAttribute('artlist-dl-processed', 'true')
    StemData.Button.style.color = ChosenColor
    StemData.Button.addEventListener(
        'click',
        function (event) {
            event.stopImmediatePropagation() // prevent premium popup upsell
            ShowSaveFilePickerForURL(
                StemAudioData.sitePlayableFilePath ||
                    StemAudioData.playableFileUrl,
                FileName + '.aac'
            )
        },
        true
    )
}

function OnStemRowAdded(StemRow, StemId, HeaderData) {
    if (StemRow.hasAttribute('artlist-dl-processed')) {
        return
    }
    if (StemRow.classList.contains('hidden')) {
        return
    }
    const StemData = GetAudioRowData(StemRow, SONG_STEMS_PAGETYPE)
    if (StemData.AudioTitle == '' || StemData.Button == null) {
        return
    }

    StemData.StemId = StemId
    StemData.Artists = HeaderData.Artists
    HeaderData.Pagetype = MUSIC_ALBUM_PAGETYPE

    const AudioData = GetAudioDataFromRowData(HeaderData)
    const StemAudioData = GetAudioDataFromRowData(StemData, AudioData)

    StemRow.__artlist_dl_data = { StemData, StemAudioData }
    WriteStem(StemData, StemAudioData)
}

function WriteDownloadAllStems(stemsList, DownloadButton) {
    const SetText = function (text) {
        DownloadButton.querySelector('span.whitespace-nowrap').innerText = text
    }

    const ChosenColor = ModifiedMusicButtonColor
    DownloadButton.setAttribute('artlist-dl-processed', 'true')
    DownloadButton.style.backgroundColor = ChosenColor
    DownloadButton.style.borderColor = ChosenColor
    DownloadButton.style.color = 'black'
    SetText('Download All Stems')

    DownloadButton.addEventListener(
        'click',
        async function (event) {
            event.stopImmediatePropagation() // prevent dropdown
            const dataList = []
            var firstData = null

            DownloadButton.disabled = true
            SetText('Downloading...')

            try {
                for (const stem of stemsList) {
                    if (!firstData) {
                        firstData = stem.StemAudioData
                    }

                    dataList.push({
                        URL:
                            stem.StemAudioData.sitePlayableFilePath ||
                            stem.StemAudioData.playableFileUrl,
                        Filename:
                            MakeFilename(
                                stem.StemAudioData,
                                SONG_STEMS_PAGETYPE
                            ) + '.aac'
                    })
                }

                const fileName = `Music Stems ${firstData.artistName} - ${firstData._songName}${firstData._songName == firstData._albumName ? '' : ` on ${firstData._albumName}.zip`}`
                await DownloadAndShowSaveFilePickerForURLsZipped(
                    dataList,
                    fileName,
                    function (idx, max) {
                        SetText(`Downloading (${idx}/${max})...`)
                    }
                )

                DownloadButton.disabled = false
                SetText('Download All Stems')
            } catch (e) {
                DownloadButton.disabled = true
                DownloadButton.style.backgroundColor = ErrorButtonColor
                DownloadButton.style.borderColor = ErrorButtonColor
                SetText('Make issue, report error in console')
                console.error(e)
                alert(
                    `Artlist Downloader: please report this in https://github.com/xNasuni/artlist-downloader\n#EWDAS>${String(e)}`
                )
                throw e
            }
        },
        true
    )
}

function WriteMusicModal(ModalContainer) {
    for (const Stem of ModalContainer.querySelectorAll(
        'div[data-testid=song-version-row],div[data-testid=versions-and-stems-modal-header]'
    )) {
        if (
            !Stem.hasAttribute('artlist-dl-processed') &&
            document.contains(Stem)
        ) {
            try {
                OnAudioRowAdded(Stem)
                Stem.setAttribute('artlist-dl-processed', 'true')
            } catch (e) {} // will fail on false positives so just hide errors
        }
    }

    var Player = ModalContainer.querySelector(
        'div[data-testid=Player]'
    )?.querySelector('div.scrollbar-thin')
    var Alt = false
    if (!Player) {
        Player = ModalContainer.querySelector('div[data-testid=Player]')
            ?.childNodes[0]
        Alt = true
    }
    if (Player) {
        const internal = getReactInternal(Player)
        const stemsList = []
        for (
            var index = 0;
            index < internal.memoizedProps.children.length;
            index++
        ) {
            const StemRow = Player.children[index]
            const StemId = internal.memoizedProps.children[index].key
            if (typeof StemId != 'string') {
                return
            }

            const Header = Alt
                ? ModalContainer.querySelector(
                      '[data-testid=versions-and-stems-modal-header]'
                  )
                : ModalContainer.querySelector(
                      'span[data-testid=stems-player-song-name]'
                  ).parentNode
            const HeaderData = GetAudioRowData(Header, SONG_STEMS_PAGETYPE)

            OnStemRowAdded(StemRow, StemId, HeaderData)
            StemRow.setAttribute('artlist-dl-processed', 'true')

            const StemDlData = StemRow.__artlist_dl_data
            if (!StemDlData) {
                return
            }

            stemsList.push({
                StemAudioData: StemDlData.StemAudioData,
                StemData: StemDlData.StemData,
                StemRow,
                StemId,
                Header,
                HeaderData,
                index
            })
        }

        for (const DownloadButton of ModalContainer.querySelectorAll(
            'button[data-testid=renderButton]'
        )) {
            if (
                !DownloadButton.hasAttribute('artlist-dl-processed') &&
                DownloadButton.parentNode.getAttribute('data-testid') ==
                    'download-all-stems-dropdown'
            ) {
                WriteDownloadAllStems(stemsList, DownloadButton)
            }
        }
    }
}

function transformIndexedObject2Array(object) {
    return Object.values(object)
}

function HandleJSONData(Data) {
    const Datatype = GetDatatype(Data)
    if (Datatype === SONGS_PAGETYPE) {
        LoadedSingleSongList.push(Data.data.songs[0])
        LoadedSongsList.push(Data.data.songs[0].similarSongs)
        return
    }
    if (Datatype === MUSIC_PAGETYPE) {
        const songs = Data.data.songList.songs
        LoadedMusicLists.push(songs)
        for (const Song of songs) {
            if (Song.versions != null) {
                LoadedMusicLists.push(Song.versions)
            }
        }
        return
    }
    if (Datatype === SFXS_PAGETYPE) {
        LoadedSfxsList.push(Data.data.sfxs[0].similarList)
        return
    }
    if (Datatype == SFXP_PAGETYPE) {
        LoadedSfxsList.push(Data.data.pack.songs)
        return
    }
    if (Datatype === SFX_PAGETYPE) {
        LoadedSfxLists.push(Data.data.sfxList.songs)
        return
    }
    if (Datatype == SONG_STEMS_PAGETYPE) {
        const songs = Data.data.songs
        for (const Song of songs) {
            if (Song.stems != null) {
                LoadedSstemsLists.push(Song.stems)
            }
        }
        return
    }

    console.warn('Not processed:', Datatype, Data)
}

function HandleRSCEntry(DataStr) {
    var Data = null

    const [_, right] = DataStr.split(/:(.+)/)

    Data = JSON.parse(right)

    var found = null

    if (typeof Data != 'object') {
        return
    }

    for (const children of Data) {
        try {
            if (
                children &&
                typeof children === 'object' &&
                'children' in children
            ) {
                for (const rscdata of children.children) {
                    if (
                        rscdata &&
                        typeof rscdata === 'object' &&
                        'album' in rscdata
                    ) {
                        LoadedMusicLists.push(rscdata.album.songs)
                    }
                    if (
                        rscdata &&
                        typeof rscdata === 'object' &&
                        'initialFirstPage' in rscdata
                    ) {
                        const firstPage = rscdata.initialFirstPage
                        if (firstPage.songs) {
                            LoadedSfxLists.push(firstPage.songs)
                        }
                    }
                    if (
                        rscdata &&
                        typeof rscdata === 'object' &&
                        'pack' in rscdata
                    ) {
                        const pack = rscdata.pack
                        if (pack.songs) {
                            LoadedSfxsList.push(pack.songs)
                        }
                    }
                    if (Array.isArray(rscdata)) {
                        for (const item of rscdata) {
                            if (
                                item &&
                                typeof item === 'object' &&
                                'songData' in item
                            ) {
                                LoadedSfxsList.push([item.songData])
                            }
                        }
                    }
                }
            }
        } catch (e) {
            console.warn(found)
            console.error(e)
            alert(
                `Artlist Downloader: please report this in https://github.com/xNasuni/artlist-downloader\n#HNRSC>${String(e)}`
            )
            throw e
        }
    }
}

function HookNextRSC() {
    var oldNextFPush = null
    var handler = function () {
        try {
            const Container = arguments[0]
            if (Container[0] != 1) {
                throw new Error('invalid format')
            }

            const DatasStr = Container[1]
            for (const DataStr of DatasStr.split('\n')) {
                try {
                    HandleRSCEntry(DataStr)
                } catch (e) {}
            }
        } catch (e) {}

        return oldNextFPush.apply(this, arguments)
    }

    function hookNextFPush() {
        if (!unsafeWindow.__next_f || !unsafeWindow.__next_f.push) {
            return
        }
        if (unsafeWindow.__next_f.push == handler) {
            return
        }

        oldNextFPush = unsafeWindow.__next_f.push
        unsafeWindow.__next_f.push = handler
    }

    if (RSCInterval != -1) {
        clearInterval(RSCInterval)
    }
    RSCInterval = setInterval(hookNextFPush)

    const observer = new MutationObserver(mutations => {
        for (const mutation of mutations) {
            for (const node of mutation.addedNodes) {
                if (
                    node.tagName === 'SCRIPT' &&
                    node.innerText.includes('self.__next_f.push')
                ) {
                    hookNextFPush()
                }
            }
        }
    })
    observer.observe(unsafeWindow.document.documentElement, {
        childList: true,
        subtree: true
    })
}

function HandleListRSC(responseText) {
    const Entries = responseText.split('\n').filter(v => !v.trim() == '')

    for (var Entry of Entries) {
        try {
            HandleRSCEntry(Entry)
        } catch (e) {}
    }
}

const SINGLE_SONG_REQUEST_STRING =
    '\nquery Songs($ids: [String!]!) {\n  songs(ids: $ids) {\n    songName\n    similarSongs {\n      \nalbumThumbFilePath\nalbumImageFilePath\nalbumId\nalbumName\nalbumNameForURL\nartistId\nartistName\nduration\ndurationTime\nexplicit\nfeaturedArtists\nisOriginal\nisNew\nlyrics\nnameForURL\noriginalVersionID\nprimaryArtists\nassetTypeId\nsitePlayableFilePath\nsongName\nsongId\nwaveSurferFilePath\nnumberOfStems\nisPreRelease\nofficialReleaseDate\ngenreCategories {\n  id\n  name\n  parentName\n}\nhook30End\nhook30Start\n\n    }\n  }\n}\n'
const SINGLE_SONG_EXPANDED_REQUEST_STRING =
    '\nquery Songs($ids: [String!]!) {\n  songs(ids: $ids) {\n    songId\n    songName\n    artistId\n    artistName\n    albumId\n    albumName\n    assetTypeId\n    duration\n    sitePlayableFilePath\n    similarSongs {\n      \nalbumThumbFilePath\nalbumImageFilePath\nalbumId\nalbumName\nalbumNameForURL\nartistId\nartistName\nduration\ndurationTime\nexplicit\nfeaturedArtists\nisOriginal\nisNew\nlyrics\nnameForURL\noriginalVersionID\nprimaryArtists\nassetTypeId\nsitePlayableFilePath\nsongName\nsongId\nwaveSurferFilePath\nnumberOfStems\nisPreRelease\nofficialReleaseDate\ngenreCategories {\n  id\n  name\n  parentName\n}\nhook30End\nhook30Start\n\n    }\n  }\n}\n'
function ApplyXHR(XHR, Datatype) {
    if (Datatype !== UNKNOWN_DATATYPE) {
        const oSend = XHR.send
        XHR.send = function (body) {
            try {
                const data = JSON.parse(body)
                if (data.query == SINGLE_SONG_REQUEST_STRING) {
                    data.query = SINGLE_SONG_EXPANDED_REQUEST_STRING
                    body = JSON.stringify(data)
                    console.log('expanded string')
                }
            } catch (e) {
                //let that sink in
            }

            oSend.apply(this, arguments)
        }
        XHR.addEventListener('readystatechange', function () {
            if (XHR.readyState == XMLHttpRequest.DONE) {
                if (Datatype == NEXTRSC_DATATYPE) {
                    HandleListRSC(XHR.responseText)
                } else {
                    var JSONData
                    try {
                        JSONData = JSON.parse(XHR.responseText)
                    } catch (e) {
                        console.warn(
                            `Couldn't parse as json: ${XHR.responseText}`
                        )
                        return
                    }
                    HandleJSONData(JSONData)
                }
            }
        })
    }
}

function HookRequests() {
    var handler = function () {
        const Method = arguments[0]
        const URL = arguments[1]

        const UrlDatatype = MatchURL(URL)
        if (UrlDatatype != UNKNOWN_DATATYPE) {
            ApplyXHR(this, UrlDatatype)
        }

        return oldXMLHttpRequestOpen.apply(this, arguments)
    }
    var handler_fetch = async function () {
        const URL = arguments[0]

        const data = await oldFetch.apply(this, arguments)

        const UrlDatatype = MatchURL(URL)
        if (UrlDatatype != UNKNOWN_DATATYPE) {
            const text = await data.clone().text()
            HandleListRSC(text)
        }

        return data
    }

    if (RequestsInterval != -1) {
        clearInterval(RequestsInterval)
    }
    RequestsInterval = setInterval(() => {
        unsafeWindow.XMLHttpRequest.prototype.open = handler
        unsafeWindow.fetch = handler_fetch
    })
}

// this makes the user-script support the [←] Backwards and [→] Forwards navigations
// aswell as switching pages because artlist doesn't navigate, but instead
// changes their HTML dynamically so that the end-user does not have to
// reload the entire page.

// by polling the changes in an albeit bad way, we can detect when this
// occurs, and as far as i know there's no other better way to do it.
// please make an issue on github and educate me if there is.

async function Initialize() {
    DontPoll = false

    console.log('found')
    LastInterval = setInterval(() => {
        const Pagetype = GetPagetype()
        if (Pagetype === SONGS_PAGETYPE || Pagetype === SFXS_PAGETYPE) {
            SongPage = GetSongPage()
            if (SongPage) {
                const BannerData = GetBannerData(SongPage, Pagetype)
                if (BannerData != false && BannerData.Button != null) {
                    if (
                        !BannerData.Button.hasAttribute('artlist-dl-processed')
                    ) {
                        const AudioData = GetAudioDataFromRowData(BannerData)
                        if (
                            AudioData != null &&
                            BannerData.AudioTitle &&
                            BannerData.Artists.length >= 1
                        ) {
                            WriteBanner(BannerData, AudioData)
                        }
                    }
                }
            }
        }

        if (Pagetype === SONGS_PAGETYPE || Pagetype == MUSIC_ALBUM_PAGETYPE) {
            const New = GetTBodyEdgeCase()
            if (TBody != New) {
                console.log('tbody edgecase', New)
            }
            TBody = New
        } else {
            const New = GetTBody()
            if (TBody != New) {
                console.log('tbody', New)
            }
            TBody = New
        }

        if (TBody != undefined && document.contains(TBody)) {
            for (const AudioRow of TBody.querySelectorAll(
                '[data-testid=AudioRow], [data-testid=AlbumRow], [data-testid=SongVariantsWrapper]'
            )) {
                if (!AudioRow.hasAttribute('artlist-dl-processed')) {
                    try {
                        OnAudioRowAdded(AudioRow)
                    } catch (e) {}
                }
            }

            for (const modal of document.querySelectorAll(
                '.ReactModal__Content'
            )) {
                WriteMusicModal(modal)
            }
        }
    }, 500)
}

HookNextRSC()
HookRequests()
document.addEventListener('DOMContentLoaded', () => {
    Initialize()
    setInterval(() => {
        if (TBody != null && !document.contains(TBody)) {
            console.log('Re-updating...')
            DontPoll = true
            TBody = null
            AudioTable = null
            SongPage = null
            Initialize()
        }
    }, 1000)
})
