module Sorting exposing
    ( Algorithm(..), allAlgorithms, algorithmName, algorithmFromString
    , Step(..), steps
    , Snapshot, snapshots
    , Role(..), roleAt
    )

{-| Sorting algorithms that record what they do instead of doing it.

Each algorithm turns a list of values into a list of [`Step`](#Step)s. Replaying
the steps over the input gives one [`Snapshot`](#Snapshot) per step, so a viewer
can move forward and backward by changing an index.

@docs Algorithm, allAlgorithms, algorithmName, algorithmFromString
@docs Step, steps
@docs Snapshot, snapshots
@docs Role, roleAt

-}

import Array exposing (Array)
import Set exposing (Set)


{-| The algorithms the viewer can run.
-}
type Algorithm
    = Bubble
    | Insertion
    | Selection


{-| Every algorithm, in the order the viewer lists them.
-}
allAlgorithms : List Algorithm
allAlgorithms =
    [ Bubble, Insertion, Selection ]


{-| The name of an algorithm, as the viewer shows it.
-}
algorithmName : Algorithm -> String
algorithmName algorithm =
    case algorithm of
        Bubble ->
            "bubble"

        Insertion ->
            "insertion"

        Selection ->
            "selection"


{-| The inverse of [`algorithmName`](#algorithmName).
-}
algorithmFromString : String -> Maybe Algorithm
algorithmFromString name =
    List.filter (\algorithm -> algorithmName algorithm == name) allAlgorithms
        |> List.head


{-| One action of a sorting algorithm, in terms of positions in the array.

  - `Compare i j` reads the values at two positions.
  - `CompareKey i key` reads the value at a position and compares it with a
    value the algorithm holds aside (insertion sort).
  - `Swap i j` exchanges the values at two positions.
  - `Write i value` writes a value at a position (insertion sort).
  - `MarkSorted i` says the position belongs to the sorted part.

-}
type Step
    = Compare Int Int
    | CompareKey Int Int
    | Swap Int Int
    | Write Int Int
    | MarkSorted Int


{-| The steps an algorithm takes to sort the values.

    steps Bubble [ 2, 1 ]
    --> [ Compare 0 1, Swap 0 1, MarkSorted 1, MarkSorted 0 ]

-}
steps : Algorithm -> List Int -> List Step
steps algorithm values =
    let
        array : Array Int
        array =
            Array.fromList values
    in
    List.reverse
        (case algorithm of
            Bubble ->
                bubblePass (Array.length array) array []

            Insertion ->
                if Array.isEmpty array then
                    []

                else
                    insertionOuter 1 array [ MarkSorted 0 ]

            Selection ->
                selectionOuter 0 array []
        )


at : Int -> Array Int -> Int
at index array =
    Array.get index array |> Maybe.withDefault 0


swapIn : Int -> Int -> Array Int -> Array Int
swapIn i j array =
    array
        |> Array.set i (at j array)
        |> Array.set j (at i array)


markAll : List Int -> List Step -> List Step
markAll indexes acc =
    List.foldl (\i rest -> MarkSorted i :: rest) acc indexes



-- Bubble sort. Steps are kept in reverse order while they are built.


bubblePass : Int -> Array Int -> List Step -> List Step
bubblePass unsorted array acc =
    if unsorted <= 1 then
        markAll (List.range 0 (unsorted - 1)) acc

    else
        let
            ( next, scanned, swapped ) =
                bubbleScan 0 (unsorted - 1) array acc False
        in
        if swapped then
            bubblePass (unsorted - 1) next (MarkSorted (unsorted - 1) :: scanned)

        else
            markAll (List.range 0 (unsorted - 1)) scanned


bubbleScan : Int -> Int -> Array Int -> List Step -> Bool -> ( Array Int, List Step, Bool )
bubbleScan j limit array acc swapped =
    if j >= limit then
        ( array, acc, swapped )

    else
        let
            compared : List Step
            compared =
                Compare j (j + 1) :: acc
        in
        if at j array > at (j + 1) array then
            bubbleScan (j + 1) limit (swapIn j (j + 1) array) (Swap j (j + 1) :: compared) True

        else
            bubbleScan (j + 1) limit array compared swapped



-- Insertion sort: shifts larger values right and writes the held key last.


insertionOuter : Int -> Array Int -> List Step -> List Step
insertionOuter i array acc =
    if i >= Array.length array then
        acc

    else
        let
            key : Int
            key =
                at i array

            ( next, hole, shifted ) =
                insertionShift key (i - 1) array acc

            placed : ( Array Int, List Step )
            placed =
                if hole /= i then
                    ( Array.set hole key next, Write hole key :: shifted )

                else
                    ( next, shifted )
        in
        insertionOuter (i + 1) (Tuple.first placed) (MarkSorted i :: Tuple.second placed)


insertionShift : Int -> Int -> Array Int -> List Step -> ( Array Int, Int, List Step )
insertionShift key j array acc =
    if j < 0 then
        ( array, 0, acc )

    else
        let
            compared : List Step
            compared =
                CompareKey j key :: acc
        in
        if at j array > key then
            let
                moved : Int
                moved =
                    at j array
            in
            insertionShift key (j - 1) (Array.set (j + 1) moved array) (Write (j + 1) moved :: compared)

        else
            ( array, j + 1, compared )



-- Selection sort: finds the smallest remaining value, then swaps it into place.


selectionOuter : Int -> Array Int -> List Step -> List Step
selectionOuter i array acc =
    if i >= Array.length array - 1 then
        markAll (List.range i (Array.length array - 1)) acc

    else
        let
            ( smallest, scanned ) =
                selectionScan (i + 1) i array acc
        in
        if smallest /= i then
            selectionOuter (i + 1) (swapIn i smallest array) (MarkSorted i :: Swap i smallest :: scanned)

        else
            selectionOuter (i + 1) array (MarkSorted i :: scanned)


selectionScan : Int -> Int -> Array Int -> List Step -> ( Int, List Step )
selectionScan j smallest array acc =
    if j >= Array.length array then
        ( smallest, acc )

    else if at j array < at smallest array then
        selectionScan (j + 1) j array (Compare j smallest :: acc)

    else
        selectionScan (j + 1) smallest array (Compare j smallest :: acc)


{-| The state of the array after some number of steps.

`description` says what the last step did, with the values it saw. `comparisons`
and `swaps` count what happened up to this point; a `Write` counts as a swap, since
it is how insertion sort moves a value.

-}
type alias Snapshot =
    { values : Array Int
    , sorted : Set Int
    , last : Maybe Step
    , description : String
    , comparisons : Int
    , swaps : Int
    }


{-| Replays the steps over the values. Snapshot 0 is the input, and snapshot `k`
is the state after `k` steps, so there are `List.length steps + 1` of them.
-}
snapshots : List Int -> List Step -> Array Snapshot
snapshots values stepList =
    let
        initial : Snapshot
        initial =
            { values = Array.fromList values
            , sorted = Set.empty
            , last = Nothing
            , description = "ready"
            , comparisons = 0
            , swaps = 0
            }
    in
    stepList
        |> List.foldl
            (\step ( current, acc ) ->
                let
                    next : Snapshot
                    next =
                        apply step current
                in
                ( next, next :: acc )
            )
            ( initial, [ initial ] )
        |> Tuple.second
        |> List.reverse
        |> Array.fromList


apply : Step -> Snapshot -> Snapshot
apply step before =
    let
        value : Int -> Int
        value index =
            at index before.values

        shown : Snapshot
        shown =
            { before | last = Just step }
    in
    case step of
        Compare i j ->
            { shown
                | description = "comparing " ++ String.fromInt (value i) ++ " and " ++ String.fromInt (value j)
                , comparisons = before.comparisons + 1
            }

        CompareKey i key ->
            { shown
                | description = "comparing " ++ String.fromInt (value i) ++ " with the key " ++ String.fromInt key
                , comparisons = before.comparisons + 1
            }

        Swap i j ->
            { shown
                | description = "swap " ++ String.fromInt (value i) ++ " and " ++ String.fromInt (value j)
                , values = swapIn i j before.values
                , swaps = before.swaps + 1
            }

        Write i v ->
            { shown
                | description = "write " ++ String.fromInt v ++ " at position " ++ String.fromInt i
                , values = Array.set i v before.values
                , swaps = before.swaps + 1
            }

        MarkSorted i ->
            let
                sorted : Set Int
                sorted =
                    Set.insert i before.sorted
            in
            { shown
                | description =
                    if Set.size sorted == Array.length before.values then
                        "sorted"

                    else
                        "position " ++ String.fromInt i ++ " is sorted"
                , sorted = sorted
            }


{-| How the viewer draws a bar.
-}
type Role
    = Plain
    | Compared
    | Moved
    | Done


{-| The role of a position in a snapshot. What the last step touched wins over
the sorted part, so a bar that is being compared stays visible.
-}
roleAt : Snapshot -> Int -> Role
roleAt snapshot index =
    case snapshot.last of
        Just (Compare i j) ->
            if index == i || index == j then
                Compared

            else
                sortedOr index snapshot

        Just (CompareKey i _) ->
            if index == i then
                Compared

            else
                sortedOr index snapshot

        Just (Swap i j) ->
            if index == i || index == j then
                Moved

            else
                sortedOr index snapshot

        Just (Write i _) ->
            if index == i then
                Moved

            else
                sortedOr index snapshot

        _ ->
            sortedOr index snapshot


sortedOr : Int -> Snapshot -> Role
sortedOr index snapshot =
    if Set.member index snapshot.sorted then
        Done

    else
        Plain
